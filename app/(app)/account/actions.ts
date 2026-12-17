"use server";

import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { resolveTodayViewer } from "@/lib/today/viewer";
import { isStaffViewer } from "@/lib/app/launch-flags";
import { prisma } from "@/lib/prisma";
import { ACCOUNT_NAME_MAX as NAME_MAX } from "@/lib/app/nav";
import { checkRateLimit } from "@/lib/rate-limit";
import { cancelEmailChange, requestEmailChange } from "@/services/account-email.service";
import { requestPasswordReset } from "@/services/password-reset.service";

/* My account → your name. Writes the existing User.fullName of the signed-in
 * account (resolved here on the server, never taken from the client), so the
 * new name shows everywhere the account name is read (Today's greeting, the
 * account menu, class pages). Open to teachers and the team; a student's name
 * stays with their registration and is not changed here. */

export async function saveAccountNameAction(raw: string): Promise<string | null> {
  const identity = await getSessionIdentity();
  const viewer = identity ? await resolveTodayViewer() : null;
  if (!identity || !viewer || viewer.userId !== identity.id) return "Please sign in again to change your name.";
  if (!viewer.views.includes("teacher") && !isStaffViewer(viewer.views)) return "Your name is changed through the team. Please get in touch.";

  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 2) return "Please enter your name.";
  if (name.length > NAME_MAX) return `Please keep your name to ${NAME_MAX} characters.`;

  try {
    await prisma.user.update({ where: { id: identity.id }, data: { fullName: name } });
  } catch (error) {
    console.error("[account] save name failed", error instanceof Error ? error.name : "error");
    return "That didn't work. Please try again.";
  }
  revalidatePath("/", "layout");
  return null;
}

/* My account → sign-in email and password, for teachers. The account is the
 * signed-in one, resolved here; the client only sends the new address and
 * the current password. See services/account-email.service.ts for how the
 * change is verified, and services/password-reset.service.ts for the reset
 * link (the same flow as Forgot password on the sign-in page). */

async function teacherAccount() {
  const identity = await getSessionIdentity();
  const viewer = identity ? await resolveTodayViewer() : null;
  if (!identity || !viewer || viewer.userId !== identity.id || !viewer.views.includes("teacher")) return null;
  return identity;
}

export async function requestEmailChangeAction(input: { newEmail: string; currentPassword: string }): Promise<{ ok: true; text: string } | { ok: false; text: string }> {
  const identity = await teacherAccount();
  if (!identity) return { ok: false, text: "Please sign in again to change your email." };
  try {
    const result = await requestEmailChange(identity.id, { newEmail: String(input?.newEmail ?? ""), currentPassword: String(input?.currentPassword ?? "") });
    if (!result.ok) return { ok: false, text: result.error };
    revalidatePath("/account/profile");
    return { ok: true, text: `We sent a confirmation link to ${result.newEmail}. Open it within an hour to finish. Until then you keep signing in with your current email.` };
  } catch (error) {
    console.error("[account] email change request failed", error instanceof Error ? error.name : "error");
    return { ok: false, text: "That didn't work. Please try again." };
  }
}

export async function cancelEmailChangeAction(): Promise<void> {
  const identity = await teacherAccount();
  if (!identity) return;
  await cancelEmailChange(identity.id);
  revalidatePath("/account/profile");
}

/** Sends the standard reset link to the account's current email. */
export async function sendPasswordResetAction(): Promise<{ ok: boolean; text: string }> {
  const identity = await teacherAccount();
  if (!identity) return { ok: false, text: "Please sign in again." };
  if (!checkRateLimit([{ key: `account-reset:user:${identity.id}:h`, limit: 5, windowMs: 60 * 60_000 }]).ok)
    return { ok: false, text: "You have asked for several links recently. Use the latest email, or try again later." };
  try {
    const result = await requestPasswordReset(identity.email);
    return result.sent
      ? { ok: true, text: `We sent a password reset link to ${identity.email}. It works once and expires in an hour; you will be signed out everywhere after resetting.` }
      : { ok: false, text: "You have asked for several links in the last hour. Use the latest email, or try again later." };
  } catch (error) {
    console.error("[account] password reset request failed", error instanceof Error ? error.name : "error");
    return { ok: false, text: "That didn't work. Please try again." };
  }
}
