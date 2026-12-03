import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";

/* Sponsors (Part D). A sponsor is an account holding an active SPONSOR
 * RoleGrant (User.role is a MySQL enum and is left untouched). A sponsor may
 * follow a student only while an ACTIVE SponsorLink joins them. These checks
 * run on every sponsor page, action and API route, BEFORE any data is read or
 * any file URL is signed. */

export const SponsorLinkStatus = z.enum(["ACTIVE", "ENDED"]);
export const SPONSOR_ROLE = "SPONSOR";

export async function isSponsor(userId: string | null | undefined) {
  if (!userId) return false;
  const grant = await prisma.roleGrant.findFirst({ where: { userId, role: SPONSOR_ROLE, revokedAt: null }, select: { id: true } });
  return Boolean(grant);
}

/** The signed-in sponsor, or null. */
export async function currentSponsor() {
  const identity = await getSessionIdentity();
  if (!identity || !(await isSponsor(identity.id))) return null;
  return { userId: identity.id, name: identity.fullName, email: identity.email };
}

/** canViewSponsoredProgress(sponsor, student): an ACTIVE SponsorLink exists
 * and the sponsor still holds the role. Nothing else grants access. */
export async function canViewSponsoredProgress(sponsorUserId: string | null | undefined, studentUserId: string | null | undefined) {
  if (!sponsorUserId || !studentUserId || sponsorUserId === studentUserId) return false;
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(studentUserId)) return false;
  const [link, role] = await Promise.all([
    prisma.sponsorLink.findFirst({ where: { sponsorUserId, studentUserId, status: "ACTIVE" }, select: { id: true } }),
    isSponsor(sponsorUserId),
  ]);
  return Boolean(link && role);
}

/** Active sponsors of a student, for the student's own transparency line. */
export async function sponsorsOf(studentUserId: string) {
  const links = await prisma.sponsorLink.findMany({ where: { studentUserId, status: "ACTIVE" }, select: { sponsorUserId: true } });
  if (!links.length) return [];
  const grants = await prisma.roleGrant.findMany({ where: { userId: { in: links.map((l) => l.sponsorUserId) }, role: SPONSOR_ROLE, revokedAt: null }, select: { userId: true } });
  const active = new Set(grants.map((g) => g.userId));
  const users = await prisma.user.findMany({ where: { id: { in: [...active] } }, select: { id: true, fullName: true } });
  return users.map((u) => u.fullName);
}
