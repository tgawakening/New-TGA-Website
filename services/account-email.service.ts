import "server-only";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendTransactionalEmail } from "@/lib/email";
import { appUrl, firstName, renderEmail } from "@/lib/email-layout";
import { recordOwnEmailChange, recordOwnEmailChangeRequest } from "@/lib/audit/admin-log";
import { emailMatchesUnpinnedHost } from "@/lib/lms/access";
import { lmsSessionsAvailable } from "@/lib/lms/schedule";
import { checkRateLimit } from "@/lib/rate-limit";
import { isProtectedSuperAdminEmail } from "@/lib/sirah/team-guard";

/* Changing your own sign-in email, verified twice:
 *   1. Identity: the account's current password, checked on the server for
 *      the signed-in account (rate limited per account before comparing).
 *   2. The new address: a confirmation link is emailed to the NEW address
 *      only. Until it is opened and confirmed, nothing about sign-in changes:
 *      the account still signs in with the old email.
 * The link token is 32 random bytes, stored only as its SHA-256, valid for an
 * hour and good for one use; only the newest request's link works. The old
 * address gets a notice when a change is requested and when it is made.
 *
 * On confirmation, in one transaction: the token is claimed (first write, so
 * two clicks cannot both succeed); the new address is checked again (not
 * another account's, not the Super Admin's, not a Zoom host's email); every
 * Zoom host matched by the old email is pinned to this account (ZoomHost.userId)
 * so the teacher keeps their classes, cohorts and earnings, and the old
 * address carries no host access; the email changes; unused password-reset
 * links (sent to the old inbox) are retired; every session ends; and the
 * change is written to the admin Activity log. */

export const EMAIL_CHANGE_MINUTES = 60;
/** Confirmation emails per account per hour. */
export const EMAIL_CHANGE_REQUESTS_PER_HOUR = 3;
export const EMAIL_IN_USE = "That email is already in use by another account.";

export const hashEmailChangeToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const isEmailChangeTokenShape = (token: unknown): token is string =>
  typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

const normalize = (email: string) => email.trim().toLowerCase();

/** An address that carries access by itself: the Super Admin's, or the email
 * of a Zoom host not yet pinned to an account (it would make its holder that
 * host). Such an address can never become someone's new sign-in email. */
export async function emailCarriesAccess(email: string, db: Pick<Prisma.TransactionClient, "zoomHost"> = prisma) {
  if (isProtectedSuperAdminEmail(email)) return true;
  if (!(await lmsSessionsAvailable())) return false;
  return emailMatchesUnpinnedHost(email, await db.zoomHost.findMany({ where: { userId: null }, select: { email: true, userId: true } }));
}

function confirmEmail(input: { fullName: string; newEmail: string; link: string }) {
  return renderEmail("Confirm your new sign-in email", {
    masthead: "The Global Awakening",
    heading: "Confirm your new sign-in email",
    paragraphs: [
      `Assalamu alaykum ${firstName(input.fullName)}, you asked to use ${input.newEmail} to sign in to your Global Awakening account.`,
      `Open the link and confirm to make the change. It works once and expires in ${EMAIL_CHANGE_MINUTES} minutes. Until then you keep signing in with your current email.`,
    ],
    action: { label: "Confirm new email", href: input.link },
    footnote: "If you did not ask for this, ignore this email and nothing changes.",
  });
}

function requestedNotice(input: { fullName: string; newEmail: string }) {
  return renderEmail("A change of sign-in email was requested", {
    masthead: "The Global Awakening",
    heading: "A change of sign-in email was requested",
    paragraphs: [
      `Assalamu alaykum ${firstName(input.fullName)}, someone signed in to your account with your password asked to change its sign-in email to ${input.newEmail}.`,
      "Nothing changes unless the link sent to that address is confirmed within the hour.",
    ],
    footnote: "If this was not you, reset your password now from the sign-in page: that also cancels the change and signs everyone out.",
  });
}

function changedNotice(input: { fullName: string; oldEmail: string; newEmail: string }) {
  return renderEmail("Your sign-in email was changed", {
    masthead: "The Global Awakening",
    heading: "Your sign-in email was changed",
    paragraphs: [
      `Assalamu alaykum ${firstName(input.fullName)}, the sign-in email for your Global Awakening account is now ${input.newEmail} (it was ${input.oldEmail}).`,
      "You were signed out everywhere. Sign in with the new email and your existing password.",
    ],
    footnote: "If you did not make this change, contact us straight away.",
  });
}

export type EmailChangeRequest = { ok: true; newEmail: string } | { ok: false; error: string };

/** Step 1, for the signed-in account (userId comes from the session, never the client). */
export async function requestEmailChange(
  userId: string,
  input: { currentPassword: string; newEmail: string },
  options: { now?: Date; app?: string } = {},
): Promise<EmailChangeRequest> {
  const now = options.now ?? new Date();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, fullName: true, role: true, status: true, passwordHash: true } });
  if (!user || user.status !== "ACTIVE") return { ok: false, error: "Please sign in again." };
  if (isProtectedSuperAdminEmail(user.email)) return { ok: false, error: "This account's email is managed in the server settings and cannot be changed here." };

  const newEmail = normalize(String(input.newEmail ?? "")).slice(0, 191);
  if (!z.email().safeParse(newEmail).success) return { ok: false, error: "Enter a valid email address." };
  if (newEmail === normalize(user.email)) return { ok: false, error: "That is already your sign-in email." };

  if (!user.passwordHash) return { ok: false, error: "Your account has no password yet. Use Reset password below first, then change your email." };
  const password = String(input.currentPassword ?? "");
  if (!password) return { ok: false, error: "Enter your current password." };
  // Counted before comparing, per account: guessing needs that account's session.
  if (!checkRateLimit([{ key: `account-email-password:user:${user.id}:15m`, limit: 5, windowMs: 15 * 60_000 }]).ok)
    return { ok: false, error: "Too many attempts. Please wait a few minutes and try again." };
  if (!(await bcrypt.compare(password, user.passwordHash))) return { ok: false, error: "Current password is incorrect." };

  // Only after the password, so "already in use" is only ever told to the account's owner.
  const clash = await prisma.user.findFirst({ where: { email: newEmail, id: { not: user.id } }, select: { id: true } });
  if (clash || (await emailCarriesAccess(newEmail))) return { ok: false, error: EMAIL_IN_USE };

  const recent = await prisma.accountEmailChange.count({ where: { userId: user.id, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
  if (recent >= EMAIL_CHANGE_REQUESTS_PER_HOUR) return { ok: false, error: "You have asked for several links in the last hour. Use the latest email, or try again later." };

  const token = randomBytes(32).toString("base64url");
  await prisma.$transaction(async (tx) => {
    // Only the newest link works.
    await tx.accountEmailChange.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    await tx.accountEmailChange.create({
      data: { userId: user.id, oldEmail: user.email, newEmail, tokenHash: hashEmailChangeToken(token), expiresAt: new Date(now.getTime() + EMAIL_CHANGE_MINUTES * 60_000), createdAt: now },
    });
    await recordOwnEmailChangeRequest(tx, user, newEmail);
  });
  const link = `${options.app ?? appUrl()}/confirm-email-change/start?token=${token}`;
  // sensitive: the email log keeps the subject and status, never the link.
  await sendTransactionalEmail({ to: newEmail, userId: user.id, emailType: "ACCOUNT_EMAIL_CHANGE_CONFIRM", sensitive: true, ...confirmEmail({ fullName: user.fullName, newEmail, link }) });
  await sendTransactionalEmail({ to: user.email, userId: user.id, emailType: "ACCOUNT_EMAIL_CHANGE_REQUESTED", ...requestedNotice({ fullName: user.fullName, newEmail }) }).catch(() => undefined);
  return { ok: true, newEmail };
}

/** The pending change behind a link, if it can still be confirmed. */
export async function findUsableEmailChange(token: unknown, now = new Date()) {
  if (!isEmailChangeTokenShape(token)) return null;
  const row = await prisma.accountEmailChange.findUnique({ where: { tokenHash: hashEmailChangeToken(token) } });
  return row && !row.usedAt && row.expiresAt > now ? row : null;
}

/** The newest unconfirmed, unexpired request for this account (for My account). */
export async function pendingEmailChange(userId: string, now = new Date()) {
  return prisma.accountEmailChange.findFirst({
    where: { userId, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { newEmail: true, expiresAt: true },
  });
}

/** Cancel the signed-in account's open request: its link stops working. */
export async function cancelEmailChange(userId: string, now = new Date()) {
  await prisma.accountEmailChange.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
}

class ChangeRefused extends Error {
  constructor(readonly reason: "invalid" | "in_use") { super(reason); }
}

export type EmailChangeResult = { ok: true; userId: string; newEmail: string } | { ok: false; reason: "invalid" | "in_use" };

/** Step 2: confirm from the link sent to the new address. */
export async function confirmEmailChange(token: unknown, now = new Date()): Promise<EmailChangeResult> {
  const row = await findUsableEmailChange(token, now);
  if (!row) return { ok: false, reason: "invalid" };
  let user: { id: string; email: string; fullName: string; role: string };
  try {
    user = await prisma.$transaction(async (tx) => {
      // Claim the link first: a second submission finds nothing to claim.
      const claimed = await tx.accountEmailChange.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (!claimed.count) throw new ChangeRefused("invalid");
      const account = await tx.user.findUnique({ where: { id: row.userId }, select: { id: true, email: true, fullName: true, role: true, status: true } });
      // The account must still be active and still on the email the request was made from.
      if (!account || account.status !== "ACTIVE" || normalize(account.email) !== normalize(row.oldEmail)) throw new ChangeRefused("invalid");
      if (isProtectedSuperAdminEmail(account.email)) throw new ChangeRefused("invalid");
      const clash = await tx.user.findFirst({ where: { email: row.newEmail, id: { not: account.id } }, select: { id: true } });
      if (clash || (await emailCarriesAccess(row.newEmail, tx))) throw new ChangeRefused("in_use");

      // Keep the teacher's classes: pin every host matched by the old email to this account.
      const hosts = await tx.zoomHost.findMany({ where: { userId: null }, select: { id: true, email: true } });
      const own = hosts.filter((host) => normalize(host.email) === normalize(account.email)).map((host) => host.id);
      if (own.length) await tx.zoomHost.updateMany({ where: { id: { in: own }, userId: null }, data: { userId: account.id } });

      // The new address was just proved by this link.
      await tx.user.update({ where: { id: account.id }, data: { email: row.newEmail, emailVerifiedAt: now } });
      await tx.accountEmailChange.update({ where: { id: row.id }, data: { confirmedAt: now } });
      await tx.accountEmailChange.updateMany({ where: { userId: account.id, usedAt: null }, data: { usedAt: now } });
      // Reset links went to the old inbox: they must not outlive the change.
      await tx.passwordResetToken.updateMany({ where: { userId: account.id, usedAt: null }, data: { usedAt: now } });
      await tx.session.deleteMany({ where: { userId: account.id } });
      await recordOwnEmailChange(tx, account, row.newEmail);
      return account;
    });
  } catch (error) {
    if (error instanceof ChangeRefused) return { ok: false, reason: error.reason };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { ok: false, reason: "in_use" };
    throw error;
  }
  const notice = changedNotice({ fullName: user.fullName, oldEmail: user.email, newEmail: row.newEmail });
  await Promise.allSettled([
    sendTransactionalEmail({ to: user.email, userId: user.id, emailType: "ACCOUNT_EMAIL_CHANGED", ...notice }),
    sendTransactionalEmail({ to: row.newEmail, userId: user.id, emailType: "ACCOUNT_EMAIL_CHANGED", ...notice }),
  ]);
  return { ok: true, userId: user.id, newEmail: row.newEmail };
}
