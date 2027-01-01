/* Wipes every Sirah order and the rows around it, for DB suites that start
 * each test from an empty Sirah dataset (the local / CI test database only:
 * each suite imports ./assert-local-db first).
 *
 * Every table with an orderId foreign key to SirahOrder that restricts the
 * delete is cleared first, children before parents, so a row left behind by
 * an earlier test or suite can never block the order delete. Add a table here
 * when the schema gains a new child of SirahOrder. */
import type { PrismaClient } from "@prisma/client";

export async function resetSirahTables(prisma: PrismaClient) {
  await prisma.sirahManualPaymentSettings.deleteMany();
  await prisma.sirahPaymentLinkSettings.deleteMany();
  await prisma.sirahManualDiscount.deleteMany();
  // Children of SirahOrder (onDelete: Restrict). SirahResumeLink cascades.
  await prisma.sirahNotification.deleteMany();
  await prisma.sirahAudit.deleteMany();
  await prisma.sirahReceipt.deleteMany();
  await prisma.sirahPaymentEvent.deleteMany();
  // Ledger rows point at plan periods, periods at plans, plans at orders.
  await prisma.sirahLedgerPayment.deleteMany();
  await prisma.sirahPaymentPeriod.deleteMany();
  await prisma.sirahPaymentPlan.deleteMany();
  await prisma.sirahAgreement.deleteMany();
  await prisma.sirahSettlement.deleteMany();
  await prisma.sirahScholarshipApplication.deleteMany();
  await prisma.sponsorLink.deleteMany();
  await prisma.sirahOrder.deleteMany();
  await prisma.sirahCohort.deleteMany();
  // The general enrolment and account rows these flows create.
  await prisma.enrollment.deleteMany();
  await prisma.manualPaymentSubmission.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.registration.deleteMany();
  await prisma.emailLog.deleteMany();
  await prisma.session.deleteMany();
  await prisma.studentProfile.deleteMany();
  await prisma.user.deleteMany();
}
