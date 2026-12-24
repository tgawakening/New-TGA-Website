import "server-only";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";

/**
 * When each student's current course access began, for scoring only (never an
 * access check). From the latest non-archived Sīrah order, as cohortStudents:
 * the earlier of its enrolment's activation and any "pay later" grace grant,
 * else the order date. An enrolment kept from an earlier batch is not linked
 * to the order, so its older date is not used. Without an order, the legacy
 * enrolment's activation.
 */
export async function courseAccessStarts(studentIds: string[]): Promise<Map<string, Date>> {
  const starts = new Map<string, Date>();
  if (!studentIds.length) return starts;
  const [orders, enrolments] = await Promise.all([
    prisma.sirahOrder.findMany({
      where: { userId: { in: studentIds }, course: { slug: SIRAH_SLUG }, archivedAt: null },
      select: { userId: true, registrationId: true, createdAt: true, graceAccessGrantedAt: true },
    }),
    prisma.enrollment.findMany({
      where: { userId: { in: studentIds }, course: { slug: SIRAH_SLUG } },
      select: { userId: true, registrationId: true, activatedAt: true },
    }),
  ]);
  const enrolment = new Map(enrolments.map((row) => [row.userId, row]));
  const latest = new Map<string, (typeof orders)[number]>();
  for (const order of orders) {
    const seen = latest.get(order.userId);
    if (!seen || order.createdAt > seen.createdAt) latest.set(order.userId, order);
  }
  for (const id of studentIds) {
    const order = latest.get(id);
    const legacy = enrolment.get(id);
    if (!order) {
      if (legacy?.activatedAt) starts.set(id, legacy.activatedAt);
      continue;
    }
    const activated = order.registrationId && legacy?.registrationId === order.registrationId ? legacy.activatedAt : null;
    const known = [activated, order.graceAccessGrantedAt].filter((at): at is Date => Boolean(at));
    starts.set(id, known.length ? new Date(Math.min(...known.map((at) => at.getTime()))) : order.createdAt);
  }
  return starts;
}
