"use server";

import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { resolveTodayViewer } from "@/lib/today/viewer";
import { isStaffViewer } from "@/lib/app/launch-flags";
import { prisma } from "@/lib/prisma";
import { ACCOUNT_NAME_MAX as NAME_MAX } from "@/lib/app/nav";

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
