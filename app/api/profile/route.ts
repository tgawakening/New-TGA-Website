import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { recordOwnEmailChange } from "@/lib/audit/admin-log";
import { hostsForIdentity, lmsSessionsAvailable } from "@/lib/lms/schedule";
import { checkRateLimit } from "@/lib/rate-limit";
import { isProtectedSuperAdminEmail } from "@/lib/sirah/team-guard";
import { profileUpdateSchema } from "@/lib/validations/profile";
import { EMAIL_IN_USE, emailCarriesAccess } from "@/services/account-email.service";

class EmailInUseError extends Error {}

/** An account whose email is its access: the Super Admin, or a teacher (a
 * Zoom host). Teachers change their email from My account, where the new
 * address is confirmed and their classes stay with them. */
async function accountCarriesAccess(user: { id: string; email: string }) {
  if (isProtectedSuperAdminEmail(user.email)) return true;
  return (await lmsSessionsAvailable()) && (await hostsForIdentity(user)).length > 0;
}

/** The email is the sign-in identity, so changing it needs the account's
 * current password. Returns the refusal, or null when the password is right. */
async function passwordRefusal(user: { id: string; passwordHash: string | null }, currentPassword: string | undefined) {
  const refuse = (error: string, status: number, headers?: HeadersInit) => NextResponse.json({ error }, { status, headers });
  if (!user.passwordHash)
    return refuse("Your account has no password yet. Set one first using Forgot password on the sign-in page, then change your email.", 400);
  if (!currentPassword) return refuse("Enter your current password to change your email.", 400);
  // Counted before comparing, per account: guessing needs that account's session.
  const limited = checkRateLimit([{ key: `profile-email-password:user:${user.id}:15m`, limit: 5, windowMs: 15 * 60_000 }]);
  if (!limited.ok)
    return refuse("Too many attempts. Please wait a few minutes and try again.", 429, { "Retry-After": String(limited.retryAfterSeconds) });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) return refuse("Current password is incorrect.", 401);
  return null;
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const json = await request.json();
    const parsed = profileUpdateSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid profile update payload.",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const newEmail = parsed.data.email;
    const emailChanged = newEmail !== user.email.trim().toLowerCase();
    if (emailChanged) {
      // Never let a student claim a teacher's access by taking the email, and
      // never let a teacher drop their own access by leaving it.
      if (await accountCarriesAccess(user)) {
        return NextResponse.json(
          { error: "This email is linked to your teaching or admin access. Change it from My account, or contact us." },
          { status: 403 },
        );
      }
      // Before any check on the new address, so "already in use" is only ever
      // told to the account's owner.
      const refusal = await passwordRefusal(user, parsed.data.currentPassword);
      if (refusal) return refusal;
      if (await emailCarriesAccess(newEmail)) {
        return NextResponse.json({ error: EMAIL_IN_USE }, { status: 409 });
      }
    }

    const updatedUser = await prisma.$transaction(async (tx) => {
      if (emailChanged) {
        const clash = await tx.user.findFirst({
          where: { email: newEmail, id: { not: user.id } },
          select: { id: true },
        });
        if (clash) throw new EmailInUseError(EMAIL_IN_USE);
      }

      await tx.user.update({
        where: { id: user.id },
        data: {
          fullName: parsed.data.fullName,
          phoneCountryCode: parsed.data.phoneCountryCode,
          phoneNumber: parsed.data.phoneNumber,
          // emailVerifiedAt is left as it is: nothing reads it to grant access.
          ...(emailChanged ? { email: newEmail } : {}),
        },
      });
      if (emailChanged) await recordOwnEmailChange(tx, user, newEmail);

      return tx.studentProfile.upsert({
        where: { userId: user.id },
        update: {
          countryCode: parsed.data.countryCode,
          countryName: parsed.data.countryName,
          timezone: parsed.data.timezone || null,
        },
        create: {
          userId: user.id,
          countryCode: parsed.data.countryCode,
          countryName: parsed.data.countryName,
          timezone: parsed.data.timezone || null,
        },
      });
    });

    return NextResponse.json({
      message: "Profile updated successfully.",
      profile: updatedUser,
      email: emailChanged ? newEmail : user.email,
    });
  } catch (error) {
    // P2002: another account took the email between the check and the update.
    if (
      error instanceof EmailInUseError ||
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        String(error.meta?.target ?? "").toLowerCase().includes("email"))
    ) {
      return NextResponse.json({ error: EMAIL_IN_USE }, { status: 409 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Profile update failed." },
      { status: 500 },
    );
  }
}
