import { prisma } from "@/lib/prisma";
import { privateJson, sirahReadAccess, sirahResponseError } from "@/lib/sirah/http";
import { sirahLeftWhere } from "@/lib/sirah/left-students";
import { paymentPlanPeriods } from "@/lib/sirah/payment-plan";
import { sirahBillingCycle } from "@/services/sirah-billing-cycle.service";
import { SirahError } from "@/services/sirah-registration.service";

export async function GET(request: Request) {
  try {
    const access = await sirahReadAccess(request);
    if (access.role === "COMMUNITY_LEAD") throw new SirahError("Student records are not available for this role.", 403);
    const plans = await prisma.sirahPaymentPlan.findMany({ where: { order: { excludedAt: null, archivedAt: null, NOT: sirahLeftWhere(new Date()) } }, include: { order: { select: { id: true, reference: true, currency: true, batchCode: true, user: { select: { fullName: true, email: true } } } }, periods: { include: { payments: { select: { amountMinor: true } } } } } });
    const cycle = await sirahBillingCycle();
    const rows = plans.flatMap(plan => {
      const overdue = paymentPlanPeriods(plan, plan.periods, undefined, cycle).filter(period => period.status === "OVERDUE");
      return overdue.length ? [{ ...plan.order, overdueCount: overdue.length, overdueMinor: overdue.reduce((sum, period) => sum + period.amountMinor - period.paidMinor, 0), oldestDueAt: overdue[0].dueAt }] : [];
    }).sort((a, b) => a.oldestDueAt.getTime() - b.oldestDueAt.getTime());
    return privateJson({ rows });
  } catch (error) { return sirahResponseError(error); }
}
