/** Referral partners never change access, cohort or email audience; for
 * reporting, partner students are counted apart from direct ones. In-memory: no database,
 * payment provider or email calls. */
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";
import { matchesPartnerFilter, parsePartnerFilter, partnerByCode, partnerLabel, splitPartnerRevenue } from "../lib/sirah/partners";
import { sumSirahFeeMonth, type SirahFeeMonthOrder } from "../lib/sirah/payment-totals";

installFakePrisma();
let registration: typeof import("../services/sirah-admin-paid-registration.service");
let confirmation: typeof import("../services/sirah-confirmation.service");
let group: typeof import("../services/sirah-group.service");
let feeMonth: typeof import("../services/sirah-fee-month.service");
let emails: typeof import("../services/sirah-classroom-email.service");
let cohort: typeof import("../lib/lms/cohort-students");
before(async () => {
  registration = await import("../services/sirah-admin-paid-registration.service");
  confirmation = await import("../services/sirah-confirmation.service");
  group = await import("../services/sirah-group.service");
  feeMonth = await import("../services/sirah-fee-month.service");
  emails = await import("../services/sirah-classroom-email.service");
  cohort = await import("../lib/lms/cohort-students");
});
const terms = { version: "TEST-MONTHLY-TERMS", commitment: "c", cancellation: "c", refund: "r", access: "a", tax: "t", cancellationTiming: "IMMEDIATE", failedPaymentAccess: "KEEP", refundAccess: "REVOKE", refundBilling: "CANCEL" };
beforeEach(() => {
  tables.clear();
  process.env.SIRAH_MONTHLY_TERMS_JSON = JSON.stringify(terms);
});

const PARTNER = "muslim-identity";
const input = (email: string, partnerCode?: string) => ({
  fullName: "Test Student", email, phone: "03001234567", country: "PK", cohort: SIRAH_BATCH, plan: "MONTHLY" as const,
  amount: "3500", method: "BANK_TRANSFER" as const, paymentDate: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
  scope: randomUUID(), ...(partnerCode ? { partnerCode } : {}),
});
type Order = Parameters<typeof confirmation.canAccessSirah>[0] & { id: string; userId: string; partnerCode: string | null };
const orders = () => table("sirahOrder") as unknown as Order[];
/** The fake does not attach these lists, so put them on the user rows. */
function enrolUsers() {
  for (const user of table("user"))
    user.enrollments = [{ status: "ACTIVE", registrationId: "r", course: { slug: SIRAH_SLUG } }];
}

test("split: 70/30 for Muslim Identity, 100% TGA for direct, and shares always add up", () => {
  assert.deepEqual(splitPartnerRevenue(350000, PARTNER), { gross: 350000, tgaShare: 245000, partnerShare: 105000 });
  assert.deepEqual(splitPartnerRevenue(350000, null), { gross: 350000, tgaShare: 350000, partnerShare: 0 });
  for (const gross of [0, 1, 2, 2999, 333333]) {
    const { tgaShare, partnerShare } = splitPartnerRevenue(gross, PARTNER);
    assert.ok(Number.isInteger(tgaShare) && partnerShare >= 0);
    assert.equal(tgaShare + partnerShare, gross);
  }
  assert.equal(partnerByCode(PARTNER)?.name, "Muslim Identity");
  assert.equal(partnerByCode(null), null);
  assert.match(partnerLabel("retired"), /no split configured/);
});

test("filter: all, direct, one partner; anything unknown means all", () => {
  assert.equal(parsePartnerFilter(PARTNER), PARTNER);
  for (const value of [undefined, "nope", ["direct"]]) assert.equal(parsePartnerFilter(value), "all");
  assert.deepEqual([null, PARTNER].map((code) => matchesPartnerFilter(code, "all")), [true, true]);
  assert.deepEqual([null, PARTNER].map((code) => matchesPartnerFilter(code, "direct")), [true, false]);
  assert.deepEqual([null, PARTNER].map((code) => matchesPartnerFilter(code, PARTNER)), [false, true]);
});

test("fee month: TGA net is direct gross plus TGA's share, per currency and after refunds", () => {
  const line = (o: Partial<SirahFeeMonthOrder>): SirahFeeMonthOrder => ({
    orderId: randomUUID(), currency: "PKR", method: "BANK_TRANSFER", feeMinor: 350000, paid: true, refundMinor: 0, partnerCode: null, ...o,
  });
  const [pkr, gbp] = sumSirahFeeMonth([
    line({ partnerCode: PARTNER }),
    line({ partnerCode: PARTNER, refundMinor: 100000 }),
    line({ partnerCode: PARTNER, paid: false }), // owed, so not yet split
    line({}),
    line({ currency: "GBP", feeMinor: 2999 }),
  ]);
  assert.equal(pkr.collectedMinor, 950000);
  assert.deepEqual(pkr.sources, [
    { partnerCode: null, paidStudents: 1, grossMinor: 350000, tgaShareMinor: 350000, partnerShareMinor: 0 },
    { partnerCode: PARTNER, paidStudents: 2, grossMinor: 600000, tgaShareMinor: 420000, partnerShareMinor: 180000 },
  ]);
  assert.equal(pkr.tgaNetMinor, 770000);
  assert.equal(gbp.tgaNetMinor, gbp.collectedMinor);
});

test("the add form accepts a known partner or none, and refuses an unknown code", () => {
  const ok = (value: object) => registration.adminPaidRegistrationSchema.safeParse(value).success;
  assert.ok(ok(input("a@example.test")));
  assert.ok(ok(input("a@example.test", PARTNER)));
  assert.ok(!ok(input("a@example.test", "unknown")));
});

test("a partner-tagged student has the same access, cohort and email audience as a direct one, counted under the partner", async () => {
  await registration.createAdminPaidRegistration(input("direct@example.test"), "admin:test");
  await registration.createAdminPaidRegistration(input("partner@example.test", PARTNER), "admin:test");
  enrolUsers();
  const [direct, partner] = orders();
  assert.equal(direct.partnerCode, null);
  assert.equal(partner.partnerCode, PARTNER);
  assert.equal(confirmation.canAccessSirah(direct), true);
  assert.equal(confirmation.canAccessSirah(partner), true);

  const both = [direct.userId, partner.userId].sort();
  const snapshot = async () => ({
    enrolled: (await emails.listEnrolledStudents()).map((s) => s.id).sort(),
    cohort: (await cohort.cohortStudents(SIRAH_BATCH)).map((s) => s.id).sort(),
  });
  const tagged = await snapshot();
  assert.deepEqual(tagged.enrolled, both);
  assert.deepEqual(tagged.cohort, both);
  // The main (direct) counts leave the partner student out; the partner's own
  // counts have just that student.
  const direct1 = await group.sirahOverviewCounts();
  const partner1 = await group.sirahOverviewCounts(undefined, PARTNER);
  assert.deepEqual([direct1.total, direct1.paid, direct1.paidThisMonth + direct1.pendingThisMonth], [1, 1, 1]);
  assert.deepEqual([partner1.total, partner1.paid, partner1.paidThisMonth + partner1.pendingThisMonth], [1, 1, 1]);

  // Removing the tag changes access, cohort and audience not at all; the
  // student moves into the direct counts.
  partner.partnerCode = null;
  assert.deepEqual(await snapshot(), tagged);
  assert.equal((await group.sirahOverviewCounts()).total, 2);
  assert.equal((await group.sirahOverviewCounts(undefined, PARTNER)).total, 0);
});

test("Overview totals split and filter by the order's partner", async () => {
  await registration.createAdminPaidRegistration(input("direct@example.test"), "admin:test");
  await registration.createAdminPaidRegistration(input("partner@example.test", PARTNER), "admin:test");
  // The fake returns every event for `events`, ignoring its REFUND filter;
  // nobody here was refunded, so leave none.
  tables.delete("sirahPaymentEvent");
  // Both have the current billing month covered.
  for (const order of table("sirahOrder")) order.nextBillingAt = new Date(Date.now() + 60 * 86400000);
  const totals = async (filter?: string) => (await feeMonth.sirahFeeMonthTotals(new Date(), filter)).currencies[0];
  const all = await totals();
  assert.equal(all.collectedMinor, 700000);
  assert.equal(all.tgaNetMinor, 595000);
  assert.equal((await totals("direct")).tgaNetMinor, 350000);
  const partner = await totals(PARTNER);
  assert.equal(partner.collectedMinor, 350000);
  assert.equal(partner.tgaNetMinor, 245000);
  assert.equal(partner.sources[0].partnerShareMinor, 105000);
  // The Overview CSV is TGA's own students only, with no partner column.
  const csv = (await feeMonth.sirahFeeMonthCsv()).csv.split("\r\n");
  assert.equal(csv.length, 2, "header and the one direct student");
  assert.match(csv[1], /direct@example\.test/);
  assert.doesNotMatch(csv.join("\n"), /partner@example\.test|Muslim Identity|Referral partner/);
});
