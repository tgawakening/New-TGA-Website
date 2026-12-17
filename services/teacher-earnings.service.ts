import "server-only";
import { prisma } from "@/lib/prisma";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { featureOpen } from "@/lib/app/launch-flags";
import { hostsForIdentity } from "@/lib/lms/schedule";
import { outstandingAdvances, resolveSharePercent, SIRAH_TEACHER_SHARE_PERCENT, teacherEarnings } from "@/lib/lms/teacher-earnings";
import type { RevenuePeriod } from "@/lib/sirah/course-revenue-period";
import { courseRevenueReport } from "./course-revenue.service";
import { sirahFeeMonthTotals } from "./sirah-fee-month.service";
import { teacherAdvanceHistory, teacherRevenueSchemaAvailable } from "./teacher-advances.service";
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

/** One currency of the current billing month, as on the admin Overview card: totals and student counts only, no student details. */
export type EarningsFeeMonthCurrency = {
  currency: string;
  paidStudents: number;
  collectedMinor: number;
  refundedMinor: number;
  pendingStudents: number;
  outstandingMinor: number;
  methods: { method: string; paidStudents: number; collectedMinor: number; refundedMinor: number; pendingStudents: number; outstandingMinor: number }[];
};

/**
 * The Sīrah money received after refunds in the host's own cohorts for a
 * period (the same figures and calculation as the admin "Payments by
 * course" report, filtered to those cohorts), the host's agreed share of it,
 * their outstanding advances and the net payable, per currency, with the
 * received money split by payment method. When the period is the current
 * month it also carries that billing month's paid, collected, pending and
 * outstanding figures (the admin Overview card), for the same cohorts.
 * Advances are a running balance, so the whole outstanding amount is
 * deducted whatever period is shown. Legacy (pre-Sīrah) registrations are a
 * separate programme and are never included. With no host, or a host who
 * teaches no cohort, nothing is read and no figures are returned.
 */
export async function sirahTeacherEarnings(period: RevenuePeriod, host: EarningsHost | null, now = new Date()) {
  const cohorts = host ? await teacherEarningsCohorts([host.id]) : [];
  const percent = host?.percent ?? SIRAH_TEACHER_SHARE_PERCENT;
  const currentMonth = period.key === period.current;
  const [report, history, feeMonth] = await Promise.all([
    cohorts.length ? courseRevenueReport(period, { cohorts }) : Promise.resolve(null),
    host ? teacherAdvanceHistory([host.id]) : Promise.resolve([]),
    cohorts.length && currentMonth ? sirahFeeMonthTotals(now, "all", { cohorts }) : Promise.resolve(null),
  ]);
  const program = report?.programs.find(item => item.id.endsWith(":sirah"));
  const advances = outstandingAdvances(history);
  return {
    period,
    percent,
    cohorts,
    title: program?.title ?? null,
    rows: teacherEarnings(program?.received ?? [], program?.refunds ?? [], percent, advances),
    /** Received money by currency and payment method (before refunds). */
    methods: program?.methods ?? [],
    advances,
    history,
    /** Money awaiting finance review is not counted until it is confirmed. */
    inReview: program?.ambiguous ?? [],
    undatedRefunds: program?.undatedRefunds ?? 0,
    feeMonth: feeMonth ? {
      monthName: feeMonth.monthName,
      start: feeMonth.start,
      end: feeMonth.end,
      // Only totals and counts leave the service: no partner split, no student rows.
      currencies: feeMonth.currencies.map((item): EarningsFeeMonthCurrency => ({
        currency: item.currency, paidStudents: item.paidStudents, collectedMinor: item.collectedMinor, refundedMinor: item.refundedMinor,
        pendingStudents: item.pendingStudents, outstandingMinor: item.outstandingMinor,
        methods: item.methods.map(row => ({ method: row.method, paidStudents: row.paidStudents, collectedMinor: row.collectedMinor, refundedMinor: row.refundedMinor, pendingStudents: row.pendingStudents, outstandingMinor: row.outstandingMinor })),
      })),
    } : null,
  };
}

export type SirahTeacherEarnings = Awaited<ReturnType<typeof sirahTeacherEarnings>>;
