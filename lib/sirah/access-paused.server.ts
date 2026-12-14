import "server-only";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG } from "@/lib/sirah/catalog";
import { sirahSchemaAvailable } from "@/lib/sirah/readiness";
import { SCHOLARSHIP_ORDER_VERSION } from "@/lib/sirah/scholarship-application";
import { CYCLE_ORDER_SELECT, cyclesForOrders } from "@/lib/sirah/student-cycles";
import { accessPausedReason, type AccessPaused } from "./access-paused";

/** Why this student's classroom is closed (lib/sirah/access-paused.ts). Call
 * only once the access check has said no. Read only, and display only: a
 * read failure returns null and the notice falls back to neutral wording. */
export async function studentAccessPaused(userId: string, now = new Date()): Promise<AccessPaused | null> {
  try {
    if (!(await sirahSchemaAvailable())) return null;
    // The same order the access check reads (services/sirah-classroom.service.ts).
    const order = await prisma.sirahOrder.findFirst({
      where: { userId, course: { slug: SIRAH_SLUG }, archivedAt: null },
      orderBy: { createdAt: "desc" },
      select: CYCLE_ORDER_SELECT,
    });
    if (!order) return accessPausedReason(null, null, now);
    const [cycle] = await cyclesForOrders([order], userId, now);
    return accessPausedReason(
      {
        paymentState: order.paymentState,
        enrolmentState: order.enrolmentState,
        paidCount: order.paidCount,
        cancelled: !!order.cancelledAt,
        accessEndsAt: order.accessEndsAt,
        programmeEnd: order.programmeEnd,
        scholarship: order.pricingVersion === SCHOLARSHIP_ORDER_VERSION,
      },
      cycle ?? null,
      now,
    );
  } catch {
    return null;
  }
}
