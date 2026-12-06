import "server-only";
import type { Prisma } from "@prisma/client";
import { activeFeeReduction } from "@/lib/sirah/agreed-fee";
import { PLAN_ACTIVATION_ACTION } from "@/lib/sirah/plan-activation";
import type { BespokeSignals } from "@/lib/sirah/standard-monthly";
import { FEE_CHANGE_ACTIONS } from "./sirah-agreed-fee.service";

type Db = Pick<Prisma.TransactionClient, "sirahAudit" | "sirahAgreement" | "sirahSettlement" | "sirahScholarshipApplication" | "sponsorLink">;

/** The bespoke-arrangement signals for one order (lib/sirah/standard-monthly.ts).
 * Read-only; pass a transaction client to read them inside one. */
export async function readBespokeSignals(db: Db, order: { id: string; userId: string; pricingVersion?: string }): Promise<BespokeSignals> {
  const [feeChanges, planActivated, agreement, pendingSettlement, scholarship, sponsored] = await Promise.all([
    db.sirahAudit.findMany({
      where: { orderId: order.id, action: { in: FEE_CHANGE_ACTIONS } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { action: true, detail: true },
    }),
    db.sirahAudit.count({ where: { orderId: order.id, action: PLAN_ACTIVATION_ACTION } }),
    db.sirahAgreement.count({ where: { orderId: order.id } }),
    db.sirahSettlement.count({ where: { orderId: order.id, status: "PENDING" } }),
    db.sirahScholarshipApplication.count({ where: { orderId: order.id } }),
    db.sponsorLink.count({ where: { studentUserId: order.userId, status: "ACTIVE" } }),
  ]);
  return {
    feeReduced: !!activeFeeReduction(feeChanges),
    planActivated: planActivated > 0,
    agreement: agreement > 0,
    pendingSettlement: pendingSettlement > 0,
    scholarship: scholarship > 0 || order.pricingVersion?.startsWith("scholarship-") === true,
    sponsored: sponsored > 0,
  };
}
