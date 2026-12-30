import "server-only";
import type { Prisma } from "@prisma/client";
import { CONVERTED_PAYING_PRICING_VERSION, type StaffManagedSignals } from "@/lib/sirah/standard-monthly";

type Db = Pick<Prisma.TransactionClient, "sirahSettlement" | "sirahScholarshipApplication" | "sponsorLink" | "sirahPaymentEvent">;

/** The staff-managed signals for one order (lib/sirah/standard-monthly.ts).
 * Read-only; pass a transaction client to read them inside one. */
export async function readStaffManagedSignals(db: Db, order: { id: string; userId: string; pricingVersion?: string }): Promise<StaffManagedSignals> {
  const [pendingSettlement, scholarship, sponsored] = await Promise.all([
    db.sirahSettlement.count({ where: { orderId: order.id, status: "PENDING" } }),
    db.sirahScholarshipApplication.count({ where: { orderId: order.id } }),
    db.sponsorLink.count({ where: { studentUserId: order.userId, status: "ACTIVE" } }),
  ]);
  return {
    pendingSettlement: pendingSettlement > 0,
    scholarship: (scholarship > 0 && order.pricingVersion !== CONVERTED_PAYING_PRICING_VERSION) || order.pricingVersion?.startsWith("scholarship-") === true,
    sponsored: sponsored > 0,
  };
}

/** The amount of the order's last received payment (first or renewal), or null. */
export async function readLastPaymentMinor(db: Pick<Db, "sirahPaymentEvent">, orderId: string) {
  const last = await db.sirahPaymentEvent.findFirst({
    where: { orderId, kind: { in: ["FIRST", "RENEWAL"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { amountMinor: true },
  });
  return last?.amountMinor ?? null;
}

/** What flatAgreedMonthly needs beyond the order row, for an order with no plan. */
export async function readFlatAgreedFacts(db: Db, order: { id: string; userId: string; pricingVersion?: string }) {
  const [signals, lastPaymentMinor] = await Promise.all([readStaffManagedSignals(db, order), readLastPaymentMinor(db, order.id)]);
  return { signals, lastPaymentMinor };
}
