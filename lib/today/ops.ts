import "server-only";
import { prisma } from "@/lib/prisma";
import { SESSION_VIEW_SELECT, lmsSessionsAvailable, phaseOf } from "@/lib/lms/schedule";
import { sirahSchemaAvailable } from "@/lib/sirah/readiness";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import { SIRAH_ROLE_LABELS, type SirahWorkspaceRole } from "@/lib/auth/sirah-workspace";
import { sirahOverviewCounts } from "@/services/sirah-group.service";
import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import { toClassItem, zonedDayRange } from "./time";
import { unreadMessagesForViewer } from "./messages";
import type { OpsToday, RegistrationItem } from "./types";

const STATE: Record<string, { state: RegistrationItem["state"]; label: string }> = {
  PAID: { state: "paid", label: "Paid" },
  UNPAID: { state: "pending", label: "Awaiting payment" },
  PROCESSING: { state: "review", label: "Processing" },
  AWAITING_REVIEW: { state: "review", label: "Receipt to review" },
  FAILED: { state: "review", label: "Payment failed" },
};

/** The workspace roles' Today. The caller has already passed
 * getSirahWorkspaceAccess(); individual records follow the Overview page's own
 * rule (a Community Lead sees counts, not names). */
export async function loadOpsToday(role: SirahWorkspaceRole, firstName: string, clock: ClassroomClock, now = new Date(), roleLabel?: string): Promise<OpsToday> {
  const canSeeStudents = role !== "COMMUNITY_LEAD";
  const { start, end } = zonedDayRange(now, clock.timeZone);
  const sirahReady = await sirahSchemaAvailable();

  const [sessions, counts, orders, unread] = await Promise.all([
    lmsSessionsAvailable().then((ok) =>
      ok
        ? prisma.lmsSession.findMany({ where: { startsAt: { gte: start, lt: end } }, select: SESSION_VIEW_SELECT, orderBy: { startsAt: "asc" } })
        : [],
    ),
    sirahReady ? sirahOverviewCounts() : null,
    sirahReady && canSeeStudents
      ? prisma.sirahOrder.findMany({
          where: { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS },
          select: { id: true, countryName: true, paymentState: true, createdAt: true, user: { select: { fullName: true } } },
          orderBy: { createdAt: "desc" },
          take: 5,
        })
      : null,
    canSeeStudents ? unreadMessagesForViewer() : Promise.resolve(null),
  ]);

  return {
    // The acting role's label ("Admin" for a delegated Admin), not the tier's.
    roleLabel: roleLabel ?? SIRAH_ROLE_LABELS[role],
    firstName,
    zone: clock.zoneName,
    classesToday: sessions.map((row) =>
      toClassItem(
        { id: row.id, title: row.title, startsAt: row.startsAt, durationMin: row.durationMin, phase: phaseOf(row, now), cohortId: row.cohortId },
        clock,
        "/admin/sirah/classroom/live",
      ),
    ),
    counts: counts
      ? { total: counts.total, paid: counts.paid, pending: counts.pending, needsReview: counts.needsReview }
      : { total: 0, paid: 0, pending: 0, needsReview: 0 },
    recentRegistrations: orders
      ? orders.map((order) => ({
          id: order.id,
          name: order.user.fullName,
          country: order.countryName,
          when: clock.shortDate.format(order.createdAt),
          ...(STATE[order.paymentState]
            ? { state: STATE[order.paymentState].state, stateLabel: STATE[order.paymentState].label }
            : { state: "other" as const, stateLabel: order.paymentState.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) }),
        }))
      : null,
    unreadMessages: unread,
    canSeeStudents,
  };
}
