/**
 * Referral-partner students are kept apart from TGA's own (direct) students:
 * the main Overview counts and the default Students list are direct only; the
 * Partners section / page report each partner's students, and their totals
 * are the sum of that partner's roster. In-memory Prisma stand-in, no
 * database.
 */
import assert from "node:assert/strict";
import test, { before, beforeEach } from "node:test";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
import { DEFAULT_SIRAH_CYCLE as C, billingMonthWindow } from "../lib/sirah/billing-cycle";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { STUDENT_PARTNER_FILTERS, partnerOrderWhere, splitPartnerRevenue } from "../lib/sirah/partners";

installFakePrisma();

let group: typeof import("../services/sirah-group.service");
let admin: typeof import("../services/sirah-admin.service");
let partners: typeof import("../services/sirah-partners.service");
let SIRAH_SLUG = "";
before(async () => {
  group = await import("../services/sirah-group.service");
  admin = await import("../services/sirah-admin.service");
  partners = await import("../services/sirah-partners.service");
  ({ SIRAH_SLUG } = await import("../lib/sirah/catalog"));
});

const PARTNER = "muslim-identity";
const pk = (iso: string) => new Date(`${iso}+05:00`);
const NOW = pk("2026-12-10T12:00:00");
const dec = billingMonthWindow(NOW, C);
const JAN_7 = pk("2027-01-07T00:00:00");

let courseId = "";
beforeEach(() => {
  tables.clear();
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG });
});

/** An active monthly student who has paid before; owes December unless overridden. */
function student(overrides: Row = {}) {
  const userId = randomUUID();
  table("user").push({ id: userId, fullName: `Student ${userId.slice(0, 6)}`, email: `${userId}@example.test` });
  const row: Row = {
    ...defaults.sirahOrder,
    id: randomUUID(), userId, courseId, batchCode: "beyond-chronology-2026",
    reference: `SIRAH-${randomUUID().toUpperCase()}`, countryCode: "PK", countryName: "Pakistan", phoneE164: "+923001234567",
    marketCode: "PK", plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 350000,
    totalMinor: 4200000, pricingVersion: "v", paymentState: "PAID", enrolmentState: "ACTIVE",
    paidCount: 1, nextBillingAt: dec.start, partnerCode: null, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  table("sirahOrder").push(row);
  return row;
}

/** One of every shape the Overview counts: paid, pending, scholarship,
 * needs attention, not yet active, group added. */
function cohort(partnerCode: string | null) {
  const tag = { partnerCode };
  return [
    student({ ...tag, nextBillingAt: JAN_7, groupAddedAt: new Date() }), // December paid, in group
    student({ ...tag, nextBillingAt: JAN_7 }), // December paid
    student({ ...tag }), // December pending
    student({ ...tag, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, totalMinor: 0 }), // scholarship
    student({ ...tag, enrolmentState: "PENDING", paymentState: "AWAITING_REVIEW", paidCount: 0, nextBillingAt: null }), // needs attention
  ];
}

const MAIN_COUNTS = [
  "total", "paid", "pending", "needsReview", "groupAdded", "groupNotAdded",
  "active", "activePaying", "paidThisMonth", "pendingThisMonth", "scholarships",
] as const;

function assertReconciles(counts: Awaited<ReturnType<typeof group.sirahOverviewCounts>>) {
  assert.equal(counts.paidThisMonth + counts.pendingThisMonth + counts.scholarships, counts.active);
}

test("partner students are excluded from every main Overview count", async () => {
  cohort(null);
  const directOnly = await group.sirahOverviewCounts(dec.start);
  assert.deepEqual(
    [directOnly.total, directOnly.active, directOnly.paidThisMonth, directOnly.pendingThisMonth, directOnly.scholarships, directOnly.needsReview],
    [5, 4, 2, 1, 1, 1],
  );
  // Add a partner cohort of the same shape (and a second, larger one).
  cohort(PARTNER);
  cohort(PARTNER);
  const withPartners = await group.sirahOverviewCounts(dec.start);
  for (const key of MAIN_COUNTS) assert.equal(withPartners[key], directOnly[key], `${key} must not count partner students`);
  assertReconciles(withPartners);
  // The explicit "direct" scope is the default.
  assert.deepEqual(await group.sirahOverviewCounts(dec.start, "direct"), withPartners);
  // The partner's own counts are its students only, and reconcile too.
  const partner = await group.sirahOverviewCounts(dec.start, PARTNER);
  assert.equal(partner.total, 10);
  assert.equal(partner.paidThisMonth, 4);
  assert.equal(partner.pendingThisMonth, 2);
  assertReconciles(partner);
});

test("the Students list: Direct only by default, one partner, or all; the CSV follows the filter", async () => {
  const direct = cohort(null);
  const partner = cohort(PARTNER);
  assert.equal(STUDENT_PARTNER_FILTERS[0].value, "direct", "Direct only is the first (default) option");
  const list = async (value?: string) =>
    (await admin.listSirahAdmin(new URLSearchParams(value ? { partner: value } : {}))).rows.map((row) => row.id).sort();
  const ids = (rows: Row[]) => rows.map((row) => row.id as string).sort();
  assert.deepEqual(await list("direct"), ids(direct));
  assert.deepEqual(await list(PARTNER), ids(partner));
  assert.deepEqual(await list("all"), ids([...direct, ...partner]));
  // No parameter (Payments, totals) still means every source.
  assert.deepEqual(await list(), ids([...direct, ...partner]));
  await assert.rejects(list("unknown"), /referral partner/);

  const csv = async (value: string) => admin.sirahCsv(await admin.listSirahAdminForCsv(new URLSearchParams({ partner: value })));
  const directCsv = await csv("direct");
  assert.ok(direct.every((row) => directCsv.includes(row.reference as string)));
  assert.ok(partner.every((row) => !directCsv.includes(row.reference as string)));
  const partnerCsv = await csv(PARTNER);
  assert.equal(partnerCsv.split("\r\n").length, partner.length + 1);
  assert.match(partnerCsv.split("\r\n")[1], /"Muslim Identity"/);
  assert.deepEqual(partnerOrderWhere("all"), {});
});

test("Partners report totals are the sum of that partner's students and match its counts", async () => {
  cohort(null);
  const rows = cohort(PARTNER);
  student({ partnerCode: PARTNER, currency: "GBP", amountMinor: 2999, nextBillingAt: JAN_7 }); // a GBP payer
  student({ partnerCode: PARTNER, enrolmentState: "CANCELLED", cancelledAt: new Date() }); // not active
  student({ partnerCode: PARTNER, excludedAt: new Date(), excludedBy: "admin:test" }); // test record: never shown
  const report = await partners.sirahPartnerReport(PARTNER, NOW);
  assert.equal(report.start.getTime(), dec.start.getTime());
  assert.equal(report.name, "Muslim Identity");

  const of = (status: string) => report.students.filter((s) => s.status === status).length;
  assert.equal(report.totals.students, report.students.length);
  assert.equal(report.students.length, rows.length + 2);
  assert.equal(report.totals.paid, of("Paid"));
  assert.equal(report.totals.pending, of("Pending"));
  assert.equal(report.totals.scholarships, of("Scholarship"));
  assert.equal(report.totals.active, report.totals.paid + report.totals.pending + report.totals.scholarships);

  // Same definitions as the Overview cards, scoped to the partner.
  const counts = await group.sirahOverviewCounts(dec.start, PARTNER);
  assert.equal(report.totals.students, counts.total);
  assert.equal(report.totals.active, counts.active);
  assert.equal(report.totals.paid, counts.paidThisMonth);
  assert.equal(report.totals.pending, counts.pendingThisMonth);
  assert.equal(report.totals.scholarships, counts.scholarships);

  // Revenue per currency is the sum of the roster's amounts, split by the helper.
  for (const currency of report.revenue) {
    const mine = report.students.filter((s) => s.currency === currency.currency);
    const paid = mine.filter((s) => s.status === "Paid" && s.amountMinor !== null);
    const owed = mine.filter((s) => s.status === "Pending");
    const gross = paid.reduce((sum, s) => sum + (s.amountMinor ?? 0), 0);
    assert.equal(currency.collectedMinor, gross);
    assert.equal(currency.outstandingMinor, owed.reduce((sum, s) => sum + (s.amountMinor ?? 0), 0));
    assert.deepEqual(currency.sources.map(({ grossMinor, tgaShareMinor, partnerShareMinor }) => ({ gross: grossMinor, tgaShare: tgaShareMinor, partnerShare: partnerShareMinor })),
      [splitPartnerRevenue(gross, PARTNER)]);
  }
  const pkr = report.revenue.find((c) => c.currency === "PKR")!;
  assert.deepEqual(pkr.sources[0], { partnerCode: PARTNER, paidStudents: 2, grossMinor: 700000, tgaShareMinor: 490000, partnerShareMinor: 210000 });

  // The Overview section lists the partner with the same totals.
  const [summary] = await partners.sirahPartnerReports(NOW);
  assert.deepEqual(summary.totals, report.totals);

  // The collaborator CSV: one line per roster student, with December status and amount.
  const { csv, filename } = await partners.sirahPartnerCsv(PARTNER, NOW);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, report.students.length + 1);
  assert.match(lines[0], /"?December status"?,"?December amount"?/);
  assert.equal(lines.filter((line) => line.includes('"Paid"')).length, report.totals.paid);
  assert.equal(lines.filter((line) => line.includes('"Pending"')).length, report.totals.pending);
  assert.match(filename, /^sirah-muslim-identity-students-2026-12\.csv$/);
});

test("an unsettled payment is never December paid: it is pending, outstanding, and in no revenue", async () => {
  const fee = (o: Row) => o.amountMinor as number;
  // Direct: one paid, one owing by date, one failed Stripe renewal on dunning
  // retry (next billing date already moved on), one receipt under review.
  const paidDirect = student({ nextBillingAt: JAN_7 });
  const owingDirect = student();
  const failedDirect = student({ method: "STRIPE", paymentState: "FAILED", paidCount: 3, nextBillingAt: JAN_7 });
  const reviewDirect = student({ paymentState: "AWAITING_REVIEW", paidCount: 1, nextBillingAt: JAN_7 });
  // Partner: one paid, one failed renewal.
  const paidPartner = student({ partnerCode: PARTNER, nextBillingAt: JAN_7 });
  const failedPartner = student({ partnerCode: PARTNER, paymentState: "FAILED", paidCount: 2, nextBillingAt: JAN_7 });

  const sets = group.sirahBillingMonthSets(dec.start);
  const ids = async (where: object) =>
    (await (await import("../lib/prisma")).prisma.sirahOrder.findMany({ where, select: { id: true } })).map((r: { id: string }) => r.id).sort();
  const paid = await ids(sets.paid);
  const pending = await ids(sets.pending);
  assert.deepEqual(paid, [paidDirect.id, paidPartner.id].sort());
  assert.deepEqual(pending, [owingDirect.id, failedDirect.id, reviewDirect.id, failedPartner.id].sort());
  assert.ok(paid.every((id) => !pending.includes(id)), "no student is in both sets");

  // Overview cards (direct): paid drops, pending holds every unsettled student once.
  const counts = await group.sirahOverviewCounts(dec.start, "direct", NOW);
  assert.equal(counts.paidThisMonth, 1);
  assert.equal(counts.pendingThisMonth, 3);
  assertReconciles(counts);

  // Fee-month revenue: their fee is outstanding, not collected.
  const { rows } = await (await import("../services/sirah-fee-month.service")).sirahFeeMonthRows(NOW);
  const line = new Map(rows.map((r) => [r.order.id, r.line]));
  for (const o of [failedDirect, reviewDirect, failedPartner]) assert.equal(line.get(o.id as string)?.paid, false);
  assert.equal(line.get(paidDirect.id as string)?.paid, true);
  const pkr = (await (await import("../services/sirah-fee-month.service")).sirahFeeMonthTotals(NOW, "direct")).currencies.find((c) => c.currency === "PKR")!;
  assert.equal(pkr.collectedMinor, fee(paidDirect));
  assert.equal(pkr.outstandingMinor, fee(owingDirect) + fee(failedDirect) + fee(reviewDirect));

  // Partners report: the failed renewal is Pending, its fee outstanding, not in the split.
  const report = await partners.sirahPartnerReport(PARTNER, NOW);
  assert.equal(report.students.find((s) => s.id === failedPartner.id)?.status, "Pending");
  assert.deepEqual([report.totals.paid, report.totals.pending], [1, 1]);
  const partnerPkr = report.revenue.find((c) => c.currency === "PKR")!;
  assert.equal(partnerPkr.collectedMinor, fee(paidPartner));
  assert.deepEqual(partnerPkr.sources[0].grossMinor, fee(paidPartner));
});

test("a partner with no students is left out of the Overview section", async () => {
  cohort(null);
  assert.deepEqual(await partners.sirahPartnerReports(NOW), []);
});
