import "server-only";
import { prisma } from "@/lib/prisma";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { featureOpen } from "@/lib/app/launch-flags";
import { hostsForIdentity } from "@/lib/lms/schedule";
import { resolveSharePercent } from "@/lib/lms/teacher-earnings";
import { teacherRevenueSchemaAvailable } from "./teacher-advances.service";
import type { Prisma } from "@prisma/client";

export type EarningsHost = { id: string; email: string; percent: number; customShare: boolean };

/**
 * Earnings are visible to the Super Admin and to a host the Super Admin has
 * designated a revenue partner (the audited ZoomHost.revenuePartner switch on
 * the admin Live classes page). Managers, community leads and other hosts are
 * refused. `hosts` are the partner hosts this viewer may see: every partner
 * for the Super Admin, only their own for a teacher.
 */
export async function teacherEarningsAccess(identity: { id: string; email: string } | null) {
  const toHost = (host: { id: string; email: string; revenueSharePercent?: { toString(): string } | null }): EarningsHost => ({
    id: host.id, email: host.email, percent: resolveSharePercent(host.revenueSharePercent ?? null), customShare: host.revenueSharePercent != null,
  });
  // Before the teacher-advances migration the share column does not exist yet: use the default.
  const partnerHosts = async (where: Prisma.ZoomHostWhereInput) => (await teacherRevenueSchemaAvailable())
    ? prisma.zoomHost.findMany({ where, select: { id: true, email: true, revenueSharePercent: true }, orderBy: { email: "asc" } })
    : prisma.zoomHost.findMany({ where, select: { id: true, email: true }, orderBy: { email: "asc" } });
  const workspace = await getSirahWorkspaceAccess();
  if (workspace?.role === "SUPER_ADMIN") {
    const hosts = await partnerHosts({ active: true, revenuePartner: true });
    // viewerLabel: "Admin" for a delegated Admin, never "Super Admin".
    return { allowed: true as const, viewer: "SUPER_ADMIN" as const, viewerLabel: workspace.actor?.role === "ADMIN" ? "Admin" : "Super Admin", hosts: hosts.map(toHost) };
  }
  const own = await hostsForIdentity(identity);
  if (!own.length) return { allowed: false as const, viewer: null, hosts: [] };
  const partners = await partnerHosts({ id: { in: own.map(host => host.id) }, active: true, revenuePartner: true });
  return partners.length
    ? { allowed: true as const, viewer: "PARTNER" as const, hosts: partners.map(toHost) }
    : { allowed: false as const, viewer: null, hosts: [] };
}

/** Launch gate (lib/app/launch-flags): whether an allowed viewer gets the real
 * page yet. The Super Admin always does; a revenue partner sees Coming soon. */
export function teacherEarningsOpen(access: Awaited<ReturnType<typeof teacherEarningsAccess>>) {
  return access.allowed && (access.viewer === "SUPER_ADMIN" || featureOpen("earnings", ["teacher"]));
}

/**
 * The cohorts a host earns from: the union, by batch code, of the cohorts
 * assigned to them for revenue (SirahCohort.revenueHostId) and the cohorts of
 * the live sessions they host (LmsSession.zoomHostId). A course run without
 * live sessions is covered by the first; the second keeps every earlier
 * assignment working. There is no fallback to every cohort: a host with
 * neither has no earnings scope.
 */
export async function teacherEarningsCohorts(hostIds: string[]) {
  if (!hostIds.length) return [];
  const [assigned, sessions] = await Promise.all([
    revenueCohorts(hostIds),
    prisma.lmsSession.findMany({ where: { zoomHostId: { in: hostIds } }, select: { cohortId: true }, distinct: ["cohortId"] }),
  ]);
  return [...new Set([...assigned, ...sessions.map(row => row.cohortId)])].sort();
}

/** Cohorts assigned to these hosts for revenue. Before the column's migration has run, none. */
async function revenueCohorts(hostIds: string[]) {
  try {
    const rows = await prisma.sirahCohort.findMany({ where: { revenueHostId: { in: hostIds } }, select: { batchCode: true } });
    return rows.map(row => row.batchCode);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2022") return [];
    throw error;
  }
}
