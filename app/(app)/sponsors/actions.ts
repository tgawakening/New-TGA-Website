"use server";

import { revalidatePath } from "next/cache";
import { endLink, grantSponsor, linkStudents, revokeSponsor, sponsorAdmin, SponsorAdminError } from "@/lib/sponsor/admin";

/* Sponsor administration actions. sponsorAdmin() (Super Admin or Manager)
 * is resolved on the server for every call. */

async function guarded(where: string, fn: (admin: NonNullable<Awaited<ReturnType<typeof sponsorAdmin>>>) => Promise<unknown>): Promise<string | null> {
  const admin = await sponsorAdmin();
  if (!admin) return "Only a Super Admin or a Manager can manage sponsors.";
  try {
    await fn(admin);
  } catch (error) {
    if (error instanceof SponsorAdminError) return error.message;
    console.error(`[sponsors] ${where} failed`, error instanceof Error ? error.name : "error");
    return "That didn't work. Please try again.";
  }
  revalidatePath("/sponsors");
  return null;
}

export async function grantAction(email: string) {
  return guarded("grant", (admin) => grantSponsor(admin, String(email ?? "")));
}

export async function revokeAction(userId: string) {
  return guarded("revoke", (admin) => revokeSponsor(admin, String(userId ?? "")));
}

export async function linkAction(sponsorUserId: string, studentIds: string[], note: string) {
  return guarded("link", (admin) => linkStudents(admin, String(sponsorUserId ?? ""), Array.isArray(studentIds) ? studentIds.map(String) : [], String(note ?? "")));
}

export async function endAction(linkId: string) {
  return guarded("end", (admin) => endLink(admin, String(linkId ?? "")));
}
