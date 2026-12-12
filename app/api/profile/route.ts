import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/session";
import { recordOwnEmailChange } from "@/lib/audit/admin-log";
import { hostsForIdentity, lmsSessionsAvailable } from "@/lib/lms/schedule";
import { isProtectedSuperAdminEmail } from "@/lib/sirah/team-guard";
import { profileUpdateSchema } from "@/lib/validations/profile";

const EMAIL_IN_USE = "That email is already in use by another account.";
class EmailInUseError extends Error {}

/** Emails that carry access by themselves: an active Zoom host's email makes
 * the account holding it a teacher, and the Super Admin's is reserved. */
async function emailCarriesAccess(email: string) {
  if (isProtectedSuperAdminEmail(email)) return true;
  return (await lmsSessionsAvailable()) && (await hostsForIdentity({ email })).length > 0;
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
      if (await emailCarriesAccess(user.email)) {
        return NextResponse.json(
          { error: "This email is linked to your teaching or admin access. Please contact us to change it." },
          { status: 403 },
        );
      }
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
