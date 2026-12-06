import "server-only";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { listEnrolledStudents } from "@/services/sirah-classroom-email.service";
import { audit } from "@/lib/majlis/access";
import { SPONSOR_ROLE } from "./policy";

/* Sponsor administration: Super Admin and Manager only (taskAdminRole). Grant
 * or revoke the Sponsor role, link a sponsor to one or more students, end a
 * link. Ending is a status change (ENDED + endedAt); rows are never deleted.
 * Every change is written to the append-only ModerationAuditLog. */

export class SponsorAdminError extends Error {}

export async function sponsorAdmin() {
  const role = await taskAdminRole();
  if (!role) return null;
  const [identity, access] = await Promise.all([getSessionIdentity(), getSirahWorkspaceAccess()]);
  // The role that actually acts (Super Admin, Admin or Manager), for the audit log.
  const actor = access?.actor ?? null;
  return { role, actorId: identity?.id ?? "super-admin", label: identity?.fullName ?? "Super Admin", actorRole: actor?.role ?? null, auditId: actor?.id ?? identity?.id ?? null, email: actor?.email ?? identity?.email ?? null };
}
type Admin = NonNullable<Awaited<ReturnType<typeof sponsorAdmin>>>;

const ID = /^[A-Za-z0-9_-]{1,191}$/;

export type SponsorRow = {
  userId: string;
  name: string;
  email: string;
  since: string;
  links: { id: string; studentUserId: string; studentName: string; studentEmail: string; startedAt: string; note: string | null }[];
};
export type EndedLink = { id: string; sponsorName: string; studentName: string; startedAt: string; endedAt: string };
export type StudentOption = { id: string; name: string; email: string; sponsored: number };
export type SponsorAdminData = { sponsors: SponsorRow[]; students: StudentOption[]; ended: EndedLink[] };

export async function sponsorAdminData(admin: Admin | null): Promise<SponsorAdminData> {
  if (!admin) throw new SponsorAdminError("Not available.");
  const [grants, links, enrolled, ended] = await Promise.all([
    prisma.roleGrant.findMany({ where: { role: SPONSOR_ROLE, revokedAt: null }, orderBy: { grantedAt: "desc" } }),
    prisma.sponsorLink.findMany({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } }),
    listEnrolledStudents(),
    prisma.sponsorLink.findMany({ where: { status: "ENDED" }, orderBy: { endedAt: "desc" }, take: 20 }),
  ]);
  const ids = [...new Set([...grants.map((g) => g.userId), ...links.flatMap((l) => [l.sponsorUserId, l.studentUserId]), ...ended.flatMap((l) => [l.sponsorUserId, l.studentUserId])])];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true } });
  const userBy = new Map(users.map((u) => [u.id, u]));
  const seen = new Set<string>();
  const sponsors: SponsorRow[] = [];
  for (const g of grants) {
    const user = userBy.get(g.userId);
    if (!user || seen.has(g.userId)) continue;
    seen.add(g.userId);
    sponsors.push({
      userId: user.id,
      name: user.fullName,
      email: user.email,
      since: g.grantedAt.toISOString(),
      links: links
        .filter((l) => l.sponsorUserId === user.id)
        .flatMap((l) => {
          const s = userBy.get(l.studentUserId);
          return s ? [{ id: l.id, studentUserId: s.id, studentName: s.fullName, studentEmail: s.email, startedAt: l.startedAt.toISOString(), note: l.note }] : [];
        }),
    });
  }
  const sponsoredCount = new Map<string, number>();
  for (const l of links) sponsoredCount.set(l.studentUserId, (sponsoredCount.get(l.studentUserId) ?? 0) + 1);
  return {
    sponsors,
    students: enrolled.map((s) => ({ id: s.id, name: s.fullName, email: s.email, sponsored: sponsoredCount.get(s.id) ?? 0 })).sort((a, b) => a.name.localeCompare(b.name)),
    ended: ended.flatMap((l) => {
      const sp = userBy.get(l.sponsorUserId);
      const st = userBy.get(l.studentUserId);
      return sp && st && l.endedAt ? [{ id: l.id, sponsorName: sp.fullName, studentName: st.fullName, startedAt: l.startedAt.toISOString(), endedAt: l.endedAt.toISOString() }] : [];
    }),
  };
}

/** Grant the Sponsor role to an existing account, found by email. */
export async function grantSponsor(admin: Admin | null, email: string) {
  if (!admin) throw new SponsorAdminError("Not available.");
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 320) throw new SponsorAdminError("Enter the sponsor's email address.");
  const user = await prisma.user.findUnique({ where: { email: clean }, select: { id: true, status: true, fullName: true } });
  if (!user || user.status !== "ACTIVE") throw new SponsorAdminError("No active account uses that email. Ask the sponsor to create an account first.");
  const existing = await prisma.roleGrant.findFirst({ where: { userId: user.id, role: SPONSOR_ROLE, revokedAt: null }, select: { id: true } });
  if (existing) return user.id;
  await prisma.roleGrant.create({ data: { userId: user.id, role: SPONSOR_ROLE, grantedBy: admin.actorId } });
  await audit({ principalId: admin.auditId, label: admin.label, email: admin.email, role: admin.actorRole }, "SPONSOR_ROLE_GRANTED", "user", user.id);
  return user.id;
}

/** Revoke the role; their active links end with it. */
export async function revokeSponsor(admin: Admin | null, userId: string, now = new Date()) {
  if (!admin) throw new SponsorAdminError("Not available.");
  if (!ID.test(userId)) throw new SponsorAdminError("That sponsor could not be found.");
  await prisma.$transaction([
    prisma.roleGrant.updateMany({ where: { userId, role: SPONSOR_ROLE, revokedAt: null }, data: { revokedAt: now, revokedBy: admin.actorId } }),
    prisma.sponsorLink.updateMany({ where: { sponsorUserId: userId, status: "ACTIVE" }, data: { status: "ENDED", endedAt: now, endedBy: admin.actorId } }),
  ]);
  await audit({ principalId: admin.auditId, label: admin.label, email: admin.email, role: admin.actorRole }, "SPONSOR_ROLE_REVOKED", "user", userId);
}

/** Link a sponsor to one or more enrolled students. Existing active links are kept. */
export async function linkStudents(admin: Admin | null, sponsorUserId: string, studentIds: string[], note: string) {
  if (!admin) throw new SponsorAdminError("Not available.");
  const ids = [...new Set(studentIds)].filter((id) => ID.test(id) && id !== sponsorUserId);
  if (!ID.test(sponsorUserId)) throw new SponsorAdminError("Choose a sponsor.");
  if (!ids.length) throw new SponsorAdminError("Choose at least one student.");
  if (ids.length > 50) throw new SponsorAdminError("Link up to 50 students at a time.");
  const grant = await prisma.roleGrant.findFirst({ where: { userId: sponsorUserId, role: SPONSOR_ROLE, revokedAt: null }, select: { id: true } });
  if (!grant) throw new SponsorAdminError("That account is not a sponsor yet.");
  const enrolled = new Set((await listEnrolledStudents()).map((s) => s.id));
  const unknown = ids.filter((id) => !enrolled.has(id));
  if (unknown.length) throw new SponsorAdminError("Only enrolled students can be linked.");
  const existing = new Set((await prisma.sponsorLink.findMany({ where: { sponsorUserId, studentUserId: { in: ids }, status: "ACTIVE" }, select: { studentUserId: true } })).map((l) => l.studentUserId));
  const fresh = ids.filter((id) => !existing.has(id));
  const cleanNote = note.trim().slice(0, 500) || null;
  for (const studentUserId of fresh) {
    const link = await prisma.sponsorLink.create({ data: { sponsorUserId, studentUserId, status: "ACTIVE", note: cleanNote, createdBy: admin.actorId } });
    await audit({ principalId: admin.auditId, label: admin.label, email: admin.email, role: admin.actorRole }, "SPONSOR_LINK_CREATED", "sponsor_link", link.id, { sponsorUserId, studentUserId });
  }
  return fresh.length;
}

export async function endLink(admin: Admin | null, linkId: string, now = new Date()) {
  if (!admin) throw new SponsorAdminError("Not available.");
  if (!ID.test(linkId)) throw new SponsorAdminError("That link could not be found.");
  const ended = await prisma.sponsorLink.updateMany({ where: { id: linkId, status: "ACTIVE" }, data: { status: "ENDED", endedAt: now, endedBy: admin.actorId } });
  if (ended.count) await audit({ principalId: admin.auditId, label: admin.label, email: admin.email, role: admin.actorRole }, "SPONSOR_LINK_ENDED", "sponsor_link", linkId);
}
