import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { installFakePrisma, defaults, table, tables, type Row } from "./fixtures/fake-prisma";
import { registerFeeStatus, registerOrdersByEmail } from "../lib/sirah/register-sheet-rows";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";

// A student who has left (lib/sirah/left-students.ts) is in no pending,
// outstanding or owed figure, while the money they paid still counts.
// In-memory database only.
installFakePrisma();
const PARTNER = "muslim-identity";
const pk = (iso: string) => new Date(`${iso}+05:00`);
const NOW = pk("2026-12-16T12:00:00");
const DEC_7 = pk("2026-12-07T00:00:00");

let group: typeof import("../services/sirah-group.service");
let admin: typeof import("../services/sirah-admin.service");
let finance: typeof import("../services/finance.service");
let feeMonth: typeof import("../services/sirah-fee-month.service");
let partners: typeof import("../services/sirah-partners.service");
let courseRevenue: typeof import("../services/course-revenue.service");
let totals: typeof import("../services/sirah-payment-totals.service");
before(async () => {
  group = await import("../services/sirah-group.service");
  admin = await import("../services/sirah-admin.service");
  finance = await import("../services/finance.service");
  feeMonth = await import("../services/sirah-fee-month.service");
  partners = await import("../services/sirah-partners.service");
  courseRevenue = await import("../services/course-revenue.service");
  totals = await import("../services/sirah-payment-totals.service");
});

let courseId = "";
beforeEach(() => {
  tables.clear();
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG, title: "Sirah" });
});

/** A monthly student who paid November and owes December, with that payment on record. */
function student(overrides: Row = {}) {
  const user = { id: randomUUID(), fullName: "Student", email: `${randomUUID()}@example.test`, role: "STUDENT", status: "ACTIVE" };
  table("user").push(user);
  const row: Row = {
    ...defaults.sirahOrder,
    id: randomUUID(), userId: user.id, courseId, batchCode: SIRAH_BATCH, reference: `SIRAH-${randomUUID().toUpperCase()}`,
    countryCode: "PK", countryName: "Pakistan", phoneE164: "", marketCode: "PK", plan: "MONTHLY", method: "JAZZCASH",
    currency: "PKR", amountMinor: 300000, totalMinor: 3600000, pricingVersion: "v", paymentState: "UNPAID",
    enrolmentState: "PENDING", paidCount: 1, paidMinor: 300000, nextBillingAt: DEC_7, partnerCode: null, isTest: false,
    graceAccessUntil: null, graceAccessReason: null, paymentPlan: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null,
    createdAt: pk("2026-11-01T00:00:00"), updatedAt: new Date(), ...overrides,
  };
  table("sirahOrder").push(row);
  table("sirahPaymentEvent").push({ id: randomUUID(), orderId: row.id, kind: "FIRST", provider: row.method, amountMinor: 300000, currency: "PKR", createdAt: pk("2026-11-07T12:00:00") });
  return row;
}

/** The two ways an order reads as left. */
const LEFT: Record<string, Row> = {
  "a CANCELLED order": { enrolmentState: "CANCELLED", cancelledAt: pk("2026-11-20T00:00:00"), accessEndsAt: pk("2026-12-01T00:00:00") },
  "a lapsed cancelled PENDING order": { enrolmentState: "PENDING", cancelledAt: pk("2026-11-20T00:00:00"), accessEndsAt: pk("2026-12-01T00:00:00") },
};
/** Every shape that reads as owing on a student who has not left. */
const OWING: Row[] = [
  { paymentState: "UNPAID" },
  { paymentState: "PROCESSING" },
  { paymentState: "FAILED", method: "STRIPE", leftType: "LEFT_BY_CHOICE" }, // without a reason, a failed card owes
  { paymentState: "UNPAID", nextBillingAt: null },
  { paymentState: "UNPAID", graceAccessUntil: new Date("2099-01-01T00:00:00Z") },
];

const listTotal = async (params: Record<string, string>) => (await admin.listSirahAdmin(new URLSearchParams({ partner: "all", ...params }))).total;

/** Every pending / outstanding / owed figure in the admin. */
async function owedFigures() {
  const out: Record<string, unknown> = {};
  for (const source of ["direct", PARTNER]) {
    const counts = await group.sirahOverviewCounts(DEC_7, source, NOW);
    out[`overview ${source}`] = [counts.pending, counts.pendingThisMonth, counts.pendingGraceThisMonth, counts.needsReview];
  }
  out.lists = [
    await listTotal({ payment: "UNPAID" }), await listTotal({ enrolment: "PENDING" }),
    await listTotal({ payment: "GRACE_ACCESS" }), await listTotal({ payment: "NEEDS_ATTENTION" }),
  ];
  const { pending, expected } = await finance.financePendingExpected(NOW);
  const { pending: owed, comingLater } = await finance.financeMonthOwed(await finance.financePeriod(undefined, NOW), NOW);
  Object.assign(out, { pending, expected, owed, comingLater });
  out.feeMonth = (await feeMonth.sirahFeeMonthTotals(NOW)).currencies.map((c) => [c.currency, c.pendingStudents, c.outstandingMinor]);
  const report = await partners.sirahPartnerReport(PARTNER, NOW);
  out.partner = [report.totals.pending, report.revenue.map((c) => c.outstandingMinor)];
  const course = (await courseRevenue.courseRevenueReport()).totals;
  out.course = [course.pending, course.due, course.upcoming, course.pendingUpcoming];
  return out;
}

for (const [name, left] of Object.entries(LEFT)) {
  test(`${name} is in no pending or owed figure, and what it paid still counts`, async () => {
    // One live student per source, so no figure is zero only because it is empty.
    for (const partnerCode of [null, PARTNER]) {
      student({ partnerCode, enrolmentState: "ACTIVE" });
      student({ partnerCode });
    }
    const before = await owedFigures();
    assert.deepEqual(before["overview direct"], [1, 2, 0, 0]);
    assert.equal((before.owed as { students: number }).students, 2);
    const received = async () => [
      (await courseRevenue.courseRevenueReport()).totals.received[0].amountMinor,
      (await totals.sirahPaymentTotals(new URLSearchParams())).currencies[0].receivedMinor,
      (await totals.sirahPaymentTotals(new URLSearchParams({ payment: "UNPAID" }))).currencies[0].receivedMinor,
    ];
    assert.deepEqual(await received(), [1200000, 1200000, 1200000]);
    for (const partnerCode of [null, PARTNER]) for (const shape of OWING) student({ partnerCode, ...shape, ...left });
    assert.deepEqual(await owedFigures(), before);
    // Ten more payments received; six of them on orders whose payment is now UNPAID.
    assert.deepEqual(await received(), [4200000, 4200000, 3000000]);
    // Staff can still ask for left students by payment status.
    assert.equal(await listTotal({ enrolment: "LEFT", payment: "UNPAID" }), 6);
  });
}

test("a cancelled card that failed is owed money until staff record that the student left", async () => {
  const [cancelled, lapsed] = Object.values(LEFT).map((state) => student({ paymentState: "FAILED", method: "STRIPE", nextBillingAt: null, ...state }));
  for (const leftType of ["LEFT_BY_CHOICE", "NO_RESPONSE"]) {
    cancelled.leftType = lapsed.leftType = leftType;
    assert.equal((await finance.financePendingExpected(NOW)).pending.students, 0);
    assert.equal((await finance.financeMonthOwed(await finance.financePeriod(undefined, NOW), NOW)).pending.students, 0);
    const counts = await group.sirahOverviewCounts(DEC_7, "direct", NOW);
    assert.deepEqual([counts.left, counts.owesNoAccess, counts.pendingThisMonth, counts.toChase], [2, 0, 0, 0], leftType);
  }
  for (const leftType of [null, "CARD_FAILED", "STILL_CONTINUING"]) {
    cancelled.leftType = lapsed.leftType = leftType;
    assert.equal((await finance.financePendingExpected(NOW)).pending.students, 2);
  }
  assert.equal((await finance.financePendingExpected(NOW)).pending.students, 2);
  assert.equal((await finance.financeMonthOwed(await finance.financePeriod(undefined, NOW), NOW)).pending.students, 2);
  const counts = await group.sirahOverviewCounts(DEC_7, "direct", NOW);
  assert.equal(counts.pending, 1, "the PENDING one");
  assert.equal(counts.pendingThisMonth, 2, "both, as finance counts them");
});

test("finance Coming later is the Overview's pay-later count; a passed date is pending", async () => {
  const open = pk("2026-12-31T23:59:59"), passed = pk("2026-12-14T23:59:59"), future = pk("2027-01-07T00:00:00");
  const [cancelled] = Object.values(LEFT);
  student({ graceAccessUntil: open }); // paused, date open
  student({ enrolmentState: "ACTIVE", graceAccessUntil: open });
  student({ paidCount: 0, nextBillingAt: null, graceAccessUntil: open }); // never paid
  student({ paymentState: "AWAITING_REVIEW", graceAccessUntil: open });
  student({ graceAccessUntil: passed }); // passed: pending
  student({ paidCount: 0, nextBillingAt: null, graceAccessUntil: passed }); // never paid, passed: pending
  student(); // no date: pending
  student({ enrolmentState: "ACTIVE", paymentState: "PAID", paidCount: 2, nextBillingAt: future, graceAccessUntil: open }); // paid: neither
  student({ ...cancelled, graceAccessUntil: open }); // left: neither
  const both = async (now: Date) => {
    const owed = await finance.financeMonthOwed(await finance.financePeriod(undefined, now), now);
    const { accessPayLater } = await group.sirahOverviewCounts(DEC_7, "direct", now);
    assert.equal(owed.comingLater.students, accessPayLater);
    return [owed.comingLater.students, owed.pending.students];
  };
  assert.deepEqual(await both(NOW), [4, 3]);
  // Once every date has passed they all move to pending, but the one under
  // review, which is neither until staff approve or reject it.
  assert.deepEqual(await both(pk("2027-01-01T12:00:00")), [0, 6]);
});

test("month pending counts an ended student only while their card payment has failed and they have not left", async () => {
  const [cancelled, lapsed] = Object.values(LEFT);
  const marked = { leftType: "STILL_CONTINUING", method: "STRIPE", paymentState: "FAILED", nextBillingAt: null };
  student({ enrolmentState: "ACTIVE" }); // owes December
  const revenue = async () => [
    (await feeMonth.sirahFeeMonthTotals(NOW)).currencies, (await partners.sirahPartnerReport(PARTNER, NOW)).totals.pending,
    group.sirahBillingMonthSets(DEC_7), (await group.sirahOverviewCounts(DEC_7, "direct", NOW)).paidThisMonth,
  ];
  const before = await revenue();
  const card = async () => {
    const counts = await group.sirahOverviewCounts(DEC_7, "direct", NOW);
    return [counts.pendingThisMonth, counts.pendingGraceThisMonth];
  };
  // Not counted: already paid (either ended shape), no failed payment, no
  // but left, a full scholarship, excluded, archived, another partner's student.
  for (const ended of [cancelled, lapsed]) {
    student({ ...marked, ...ended, paymentState: "PAID" });
    student({ ...marked, ...ended, paymentState: "UNPAID" });
    student({ ...marked, ...ended, leftType: "LEFT_BY_CHOICE" });
    student({ ...marked, ...ended, leftType: null, leftReason: "Moved abroad" });
    student({ ...marked, ...ended, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 });
    student({ ...marked, ...ended, excludedAt: new Date() });
    student({ ...marked, ...ended, archivedAt: new Date() });
  }
  student({ ...marked, ...cancelled, partnerCode: PARTNER });
  assert.deepEqual(await card(), [1, 0]);
  const failed = student({ ...marked, ...cancelled });
  assert.deepEqual(await card(), [2, 0]);
  // An open pay-later date puts a lapsed one on the arranged side, as in finance's Expected.
  student({ ...marked, ...lapsed, graceAccessUntil: new Date("2099-01-01T00:00:00Z") });
  assert.deepEqual(await card(), [3, 1]);
  assert.equal((await finance.financePendingExpected(NOW)).expected.students, 1);
  // Paid since: out again.
  failed.paymentState = "PAID";
  assert.deepEqual(await card(), [2, 1]);
  assert.deepEqual(await revenue(), before, "revenue sets, fee month and partner figures never move");
});

test("the month pending card, filter and pill agree on every shape of order", async () => {
  const { sirahMonthPill, sirahOwesMonth } = await import("../lib/sirah/month-owing");
  const future = new Date("2099-01-07T00:00:00Z");
  const states: Row[] = [{ enrolmentState: "ACTIVE" }, { enrolmentState: "COMPLETED" }, { enrolmentState: "PENDING" }, ...Object.values(LEFT), { enrolmentState: "ACTIVE", cancelledAt: new Date(), accessEndsAt: future }];
  for (const state of states) for (const paymentState of ["PAID", "UNPAID", "FAILED", "PROCESSING", "AWAITING_REVIEW"])
    for (const leftType of [null, "LEFT_BY_CHOICE", "CARD_FAILED", "STILL_CONTINUING"]) for (const nextBillingAt of [null, DEC_7, future])
      for (const method of ["STRIPE", "JAZZCASH"]) student({ ...state, paymentState, leftType, nextBillingAt, method });
  student({ enrolmentState: "ACTIVE", pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 });

  const now = new Date();
  const search = (page: number) => new URLSearchParams({ payment: "MONTH_PENDING", partner: "direct", page: String(page) });
  const { total, billingMonth, rows } = await admin.listSirahAdmin(search(1));
  assert.ok(total > 0);
  assert.equal((await group.sirahOverviewCounts(undefined, "direct", now)).pendingThisMonth, total);
  const listed = new Set(rows.map((row) => row.id)); // the in-memory client does not page
  assert.equal(listed.size, total);
  const { sirahOwedMonths } = await import("../services/sirah-paid-through.service");
  const owed = await sirahOwedMonths({}, new Date(billingMonth.start), now);
  for (const stored of table("sirahOrder")) {
    const row = { ...stored, owedMonth: owed.get(String(stored.id)) ?? null, planPaidTo: null } as unknown as Parameters<typeof sirahMonthPill>[0] & Row;
    const owes = listed.has(String((row as Row).id));
    const shape = JSON.stringify([(row as Row).enrolmentState, (row as Row).cancelledAt, (row as Row).paymentState, (row as Row).leftType, (row as Row).nextBillingAt, (row as Row).method]);
    assert.equal(sirahOwesMonth(row, billingMonth.start, now), owes, shape);
    if ((row as Row).amountMinor === 0) continue; // the pill reads "Scholarship"
    // A stopped renewal keeps no due date in practice (cancelling clears it).
    if ((row as Row).enrolmentState === "ACTIVE" && (row as Row).cancelledAt && (row as Row).nextBillingAt) continue;
    const pill = sirahMonthPill(row, billingMonth, now);
    assert.equal(pill?.paid === false, owes, shape);
  }
  const continuing = { enrolmentState: "CANCELLED", cancelledAt: DEC_7, accessEndsAt: null, leftType: "STILL_CONTINUING", leftReason: null, method: "STRIPE", paymentState: "FAILED", nextBillingAt: null, paidCount: 1, pricingVersion: "v", amountMinor: 1, owedMonth: null, planPaidTo: null };
  const december = { name: "December", start: DEC_7 };
  assert.deepEqual(sirahMonthPill(continuing, december, NOW), { paid: false, label: "December pending", state: "FAILED" });
  assert.equal(sirahMonthPill({ ...continuing, paymentState: "PAID" }, december, NOW), null);
});

test("the to-chase filter leaves out open pay-later grants, and equals the Overview number", async () => {
  const future = new Date("2099-01-01T00:00:00Z"), past = new Date("2020-01-01T00:00:00Z");
  const [cancelled] = Object.values(LEFT);
  const continuing = { ...cancelled, leftType: "STILL_CONTINUING", method: "STRIPE", paymentState: "FAILED", nextBillingAt: null };
  const chase = [
    student({ enrolmentState: "ACTIVE", nextBillingAt: past }), // no grace date
    student({ nextBillingAt: past }), // lapsed, no grace date
    student({ nextBillingAt: past, graceAccessUntil: past }), // grant expired
    student(continuing), // no grace date, enrolment CANCELLED
    student({ ...continuing, graceAccessUntil: future }), // a grant never applies to CANCELLED
  ].map((row) => row.id);
  student({ enrolmentState: "ACTIVE", nextBillingAt: past, graceAccessUntil: future }); // arranged
  student({ nextBillingAt: past, graceAccessUntil: future }); // arranged
  student({ enrolmentState: "ACTIVE", paymentState: "PAID", paidCount: 12, nextBillingAt: future }); // owes nothing
  student({ ...cancelled, nextBillingAt: past }); // left
  student({ nextBillingAt: past, partnerCode: PARTNER }); // not in the direct Overview

  const list = await admin.listSirahAdmin(new URLSearchParams({ payment: "MONTH_TO_CHASE", partner: "direct" }));
  assert.deepEqual(list.rows.map((row) => row.id).sort(), chase.sort());
  const counts = await group.sirahOverviewCounts(undefined, "direct", new Date());
  assert.equal(counts.pendingThisMonth, 7, "the card still counts everyone owing");
  assert.equal(list.total, counts.pendingThisMonth - counts.pendingGraceThisMonth);
  assert.equal(counts.toChase, list.total);
  assert.deepEqual(counts.toChaseSplit, { manual: 3, stripe: 2 });

  // The in-memory client has no SQL NULL: check that empty dates are asked for by name.
  const { sirahNoActiveGraceWhere } = await import("../lib/sirah/fee-status");
  assert.deepEqual(sirahNoActiveGraceWhere(NOW).OR[0], { graceAccessUntil: null });
});

test("the pill of a student who has left reads 'Left, nothing owed', unless a receipt awaits review", async () => {
  const { sirahLeftNothingOwed } = await import("../lib/sirah/left-students");
  const { sirahMonthPill } = await import("../lib/sirah/month-owing");
  type Order = Parameters<typeof sirahMonthPill>[0] & Parameters<typeof sirahLeftNothingOwed>[0];
  const order = (overrides: Row) => student({ leftType: null, ...overrides }) as unknown as Order;
  const december = { name: "December", start: DEC_7 };
  for (const left of Object.values(LEFT)) {
    const unpaid = order(left); // still has its December due date
    assert.equal(sirahMonthPill(unpaid, december, NOW), null, "no month pending pill");
    assert.equal(sirahLeftNothingOwed(unpaid, NOW), true);
    // Marked as left with a failed card: no month owed, and the row shows "Left".
    assert.equal(sirahMonthPill(order({ ...left, method: "STRIPE", paymentState: "FAILED", leftType: "LEFT_BY_CHOICE" }), december, NOW), null);
    for (const paymentState of ["AWAITING_REVIEW", "FAILED", "PAID", "REFUNDED"])
      assert.equal(sirahLeftNothingOwed(order({ ...left, paymentState }), NOW), false, paymentState);
    assert.equal(sirahLeftNothingOwed(order({ ...left, leftType: "STILL_CONTINUING" }), NOW), false);
  }
  assert.equal(sirahLeftNothingOwed(order({}), NOW), false, "a lapsed student who has not left still owes");
});

test("a past month's owed figure does not change when a student leaves later", async () => {
  const later = pk("2027-02-10T12:00:00");
  const row = student({ enrolmentState: "ACTIVE", programmeStart: pk("2026-11-07T00:00:00") });
  const december = async () => finance.financeMonthOwed(await finance.financePeriod("2026-12", later), later);
  const before = await december();
  assert.equal(before.pending.students, 1);
  Object.assign(row, { enrolmentState: "CANCELLED", cancelledAt: pk("2027-01-20T00:00:00"), nextBillingAt: null });
  assert.deepEqual(await december(), before);
});

test("the register sheet reads a left student as cancelled, and shows a live order before a left one", () => {
  const user = { fullName: "A", email: "a@example.test" };
  const base = { ...student(), user, events: [], hasMonthlyPlan: false } as unknown as Parameters<typeof registerFeeStatus>[0];
  assert.equal(registerFeeStatus(base, NOW), "December pending");
  for (const left of Object.values(LEFT)) {
    const order = { ...base, ...left, createdAt: NOW, graceAccessUntil: pk("2026-12-31T23:59:59") } as typeof base;
    assert.equal(registerFeeStatus(order, NOW), "Cancelled / refunded");
    assert.equal(registerOrdersByEmail([order, base], NOW).get(user.email), base);
  }
});
