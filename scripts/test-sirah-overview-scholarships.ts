/**
 * Sīrah Overview headline cards: the funnel reconciles (active students =
 * <month> paid + <month> pending + scholarships); full-scholarship (zero-fee)
 * students owe nothing, so they are never in a paid / pending figure and are
 * counted in "Scholarships" and "Active students"; the month labels follow
 * the 7th-based billing cycle. In-memory Prisma stand-in, no
 * database.
 */
import assert from "node:assert/strict";
import test, { before, beforeEach } from "node:test";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
import { DEFAULT_SIRAH_CYCLE as C, billingMonthWindow } from "../lib/sirah/billing-cycle";
import { sirahOverviewReconcileCaption, sirahOverviewTiles, sirahPendingSplitHint } from "../lib/sirah/overview-tiles";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";

installFakePrisma();

let sirahOverviewCounts: typeof import("../services/sirah-group.service").sirahOverviewCounts;
let SIRAH_SLUG = "";
before(async () => {
  ({ sirahOverviewCounts } = await import("../services/sirah-group.service"));
  ({ SIRAH_SLUG } = await import("../lib/sirah/catalog"));
});

const pk = (iso: string) => new Date(`${iso}+05:00`);
const dec = billingMonthWindow(pk("2026-12-10T12:00:00"), C);
const JAN_7 = pk("2027-01-07T00:00:00");

let courseId = "";
beforeEach(() => {
  tables.clear();
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG });
});

/** An active monthly student who has paid before; owes December unless overridden. */
function student(overrides: Row = {}) {
  const row: Row = {
    ...defaults.sirahOrder,
    id: randomUUID(), userId: randomUUID(), courseId, batchCode: "beyond-chronology-2026",
    reference: `SIRAH-${randomUUID().toUpperCase()}`, countryCode: "PK", countryName: "Pakistan",
    marketCode: "PK", plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 600000,
    totalMinor: 7200000, pricingVersion: "v", paymentState: "PAID", enrolmentState: "ACTIVE",
    paidCount: 1, nextBillingAt: dec.start, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  table("sirahOrder").push(row);
  return row;
}
const fullScholarship = (overrides: Row = {}) =>
  student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, totalMinor: 0, ...overrides });

test("a zero-fee scholarship is not in month-pending and is in Scholarships", async () => {
  student(); // owes December
  student({ nextBillingAt: JAN_7 }); // paid December
  // Worst case: a full scholarship carrying a paid count and a due date
  // inside December, exactly the shape that used to read as owing.
  fullScholarship();
  fullScholarship({ paymentState: "UNPAID", paidCount: 0, nextBillingAt: null });
  // A partial scholarship has a fee: it is a paying student and does owe.
  student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 100000 });

  const counts = await sirahOverviewCounts(dec.start);
  assert.equal(counts.pendingThisMonth, 2, "the paying student and the partial scholarship owe December");
  assert.equal(counts.paidThisMonth, 1, "a full scholarship is never 'paid this month' either");
  assert.equal(counts.scholarships, 2);
  assert.equal(counts.active, 5, "scholarships are active students");
  assert.equal(counts.total, 5, "Total registered still counts every registration");
});

test("Scholarships counts only active, in-scope full scholarships", async () => {
  fullScholarship();
  fullScholarship({ enrolmentState: "COMPLETED" });
  fullScholarship({ enrolmentState: "CANCELLED", cancelledAt: new Date() });
  fullScholarship({ cancelledAt: new Date() });
  fullScholarship({ excludedAt: new Date(), excludedBy: "admin:test" });
  fullScholarship({ archivedAt: new Date() });
  fullScholarship({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 0 });
  const counts = await sirahOverviewCounts(dec.start);
  assert.equal(counts.scholarships, 2);
  assert.equal(counts.pendingThisMonth, 0);
  assert.equal(counts.pending, 0, "a full scholarship is never 'payment pending'");
});

/** The funnel identities, which hold while no owing student has lapsed access. */
function assertReconciles(counts: Awaited<ReturnType<typeof sirahOverviewCounts>>) {
  assert.equal(counts.paidThisMonth + counts.pendingThisMonth, counts.activePaying);
  assert.equal(counts.paidThisMonth + counts.pendingThisMonth + counts.scholarships, counts.active);
  assert.ok(counts.paidThisMonth >= 0 && counts.pendingThisMonth >= 0);
}

test("active students = month paid + month pending + scholarships, exactly", async () => {
  student(); // owes December
  student({ paymentState: "UNPAID" }); // stale flag, still owes December
  student({ nextBillingAt: JAN_7 }); // paid December
  student({ enrolmentState: "COMPLETED", nextBillingAt: JAN_7 }); // completed, paid
  // Annual payer: paid up front, no next billing date. Covered, so paid.
  student({ plan: "ANNUAL", amountMinor: 7200000, nextBillingAt: null });
  // Active with no payment on record yet and a due date in December: owes.
  student({ paidCount: 0, paymentState: "UNPAID" });
  // A partial scholarship pays a fee: a paying student, paid for December.
  student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 100000, nextBillingAt: JAN_7 });
  // Zero-fee full scholarships, in every billing shape.
  fullScholarship();
  fullScholarship({ nextBillingAt: JAN_7 });
  fullScholarship({ paymentState: "UNPAID", paidCount: 0, nextBillingAt: null });
  // Not active: counted in Total registered only.
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 0, nextBillingAt: null });
  student({ enrolmentState: "CANCELLED", cancelledAt: new Date() });
  student({ cancelledAt: new Date(), nextBillingAt: JAN_7 });
  fullScholarship({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 0 });
  // Out of scope altogether.
  student({ excludedAt: new Date(), excludedBy: "admin:test" });
  student({ archivedAt: new Date() });

  const counts = await sirahOverviewCounts(dec.start);
  assert.equal(counts.total, 14);
  assert.equal(counts.active, 10);
  assert.equal(counts.scholarships, 3);
  assert.equal(counts.activePaying, 7);
  assert.equal(counts.paidThisMonth, 4);
  assert.equal(counts.pendingThisMonth, 3);
  assertReconciles(counts);
});

test("a student whose access lapsed for non-payment still counts as month-pending", async () => {
  student(); // active, owes December
  student({ nextBillingAt: JAN_7 }); // paid December
  const before = await sirahOverviewCounts(dec.start);
  // Past the grace day the renewal sweep pauses access: enrolment PENDING,
  // payment UNPAID, next billing date still the December billing day.
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 1 });
  student({ enrolmentState: "PENDING", paymentState: "FAILED", paidCount: 2, nextBillingAt: pk("2026-11-07T00:00:00") });
  // Not owing students: a never-paid registration, a lapsed full scholarship,
  // a cancelled, an excluded and an archived student.
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 0 });
  fullScholarship({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 1 });
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", cancelledAt: new Date() });
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", excludedAt: new Date(), excludedBy: "admin:test" });
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", archivedAt: new Date() });
  const after = await sirahOverviewCounts(dec.start);
  assert.equal(before.pendingThisMonth, 1);
  assert.equal(after.pendingThisMonth, 3, "both lapsed paying students owe December");
  assert.equal(after.paidThisMonth, before.paidThisMonth, "December paid is unchanged");
  assert.equal(after.active, before.active, "lapsed students are not Active students");
  assert.equal(after.scholarships, before.scholarships);
});

test("a failed or under-review payment counts as month-pending whatever the next billing date", async () => {
  const now = pk("2026-12-16T12:00:00");
  student(); // owes December by date
  student({ nextBillingAt: JAN_7 }); // paid December
  const before = await sirahOverviewCounts(dec.start, "direct", now);
  // A failed Stripe renewal on dunning retry: next billing date already moved on.
  student({ paymentState: "FAILED", paidCount: 3, nextBillingAt: JAN_7 });
  student({ paymentState: "AWAITING_REVIEW", paidCount: 1, nextBillingAt: JAN_7 });
  student({ enrolmentState: "PENDING", paymentState: "PROCESSING", paidCount: 2, nextBillingAt: JAN_7 });
  // Owes by date and failed: counted once.
  student({ paymentState: "FAILED", paidCount: 2 });
  // Not owing: a first receipt under review (never paid), a full scholarship,
  // a cancelled student and a rejected receipt with the month paid.
  student({ enrolmentState: "PENDING", paymentState: "AWAITING_REVIEW", paidCount: 0, nextBillingAt: null });
  fullScholarship({ paymentState: "FAILED", paidCount: 1, nextBillingAt: JAN_7 });
  student({ enrolmentState: "CANCELLED", cancelledAt: new Date(), paymentState: "FAILED", nextBillingAt: JAN_7 });
  student({ paymentState: "REJECTED", nextBillingAt: JAN_7 });
  const after = await sirahOverviewCounts(dec.start, "direct", now);
  assert.equal(before.pendingThisMonth, 1);
  assert.equal(after.pendingThisMonth, 5);
  assert.equal(after.pendingGraceThisMonth, 0, "none of them has a pay-later grant: all to chase");
  assert.equal(after.needsReview, 6, "they also stay in Needs attention, all but the cancelled student whose card failed");
});

test("a zero-fee scholarship moves only Scholarships and Active students", async () => {
  student();
  student({ nextBillingAt: JAN_7 });
  const without = await sirahOverviewCounts(dec.start);
  fullScholarship(); // shaped like an owing student, but owes nothing
  const withOne = await sirahOverviewCounts(dec.start);
  assert.equal(withOne.paidThisMonth, without.paidThisMonth);
  assert.equal(withOne.pendingThisMonth, without.pendingThisMonth);
  assert.equal(withOne.scholarships, without.scholarships + 1);
  assert.equal(withOne.active, without.active + 1);
  assertReconciles(without);
  assertReconciles(withOne);
});

test("the funnel cards are in order and the month labels follow the billing month", () => {
  const counts = { total: 26, withAccess: 8, accessPaid: 4, accessScholarships: 3, accessPayLater: 1, accessDue: 0, lockedOut: 5, cancelledNotLeft: 2, pendingThisMonth: 3, pendingGraceThisMonth: 1, needsReview: 1, left: 11, leftBreakdown: { LEFT_BY_CHOICE: 6, CARD_FAILED: 3, REMOVED_BY_TGA: 0, OTHER: 0, CARD_FAILED_UNCONFIRMED: 0, NOT_MARKED: 2 } };
  const before = billingMonthWindow(pk("2027-01-06T23:59:59"), C);
  const after = billingMonthWindow(pk("2027-01-07T00:00:00"), C);
  const decTiles = sirahOverviewTiles(counts, before.monthName, true);
  assert.deepEqual(decTiles.map((t) => t.label), [
    "Total registered", "Active students", "December paid", "December pending", "Paying later (granted)", "Scholarships", "Needs attention", "Left students",
  ]);
  assert.deepEqual(decTiles.map((t) => t.value), [26, 8, 4, 3, 1, 3, 1, 11]);
  assert.equal(decTiles[0].hint, "All direct registrations");
  assert.equal(decTiles[1].hint, "Can open the course now");
  assert.equal(decTiles[3].hint, "3 owe December - 1 with a pay-later arrangement, 2 to chase");
  assert.equal(decTiles[3].href, "/admin/sirah?payment=MONTH_TO_CHASE");
  assert.deepEqual(decTiles[4], { label: "Paying later (granted)", value: 1, hint: "Not paid yet, with LMS access granted until a set date", href: "/admin/sirah?payment=GRACE_ACCESS" });
  assert.deepEqual(decTiles[5], { label: "Scholarships", value: 3, hint: "On full scholarship, with course access", href: null });
  assert.deepEqual(decTiles[7], { label: "Left students", value: 11, hint: "6 by choice, 3 card failed, 2 not marked", href: "/admin/sirah?enrolment=LEFT" });
  assert.equal(sirahOverviewReconcileCaption(counts, before.monthName), "Total 26 = Active 8 + Left 11 + Locked out or cancelled 7 (5 locked out, 2 cancelled but not counted as left). Active 8 = December paid 4 + scholarships 3 + pay later 1.");
  assert.equal(sirahOverviewReconcileCaption({ ...counts, total: 26, withAccess: 10, accessDue: 2, cancelledNotLeft: 0 }, "January"), "Total 26 = Active 10 + Left 11 + Locked out 5. Active 10 = January paid 4 + scholarships 3 + pay later 1 + January due but access still open 2.");
  const janTiles = sirahOverviewTiles(counts, after.monthName, true);
  assert.equal(janTiles[2].label, "January paid");
  assert.equal(janTiles[3].label, "January pending");
  assert.equal(janTiles[3].hint, "3 owe January - 1 with a pay-later arrangement, 2 to chase");
  // Community leads get no student links.
  assert.ok(sirahOverviewTiles(counts, "December", false).every((t) => t.href === null));
});

test("December pending splits into pay-later (open grant, PENDING included) and to chase; an expired grant is to chase", async () => {
  const now = pk("2026-12-16T12:00:00");
  const reason = "Salary on the 25th";
  student(); // owes, no grant: to chase
  student({ graceAccessUntil: pk("2026-12-31T23:59:59.999"), graceAccessReason: reason }); // owes, open grant
  student({ graceAccessUntil: pk("2026-12-10T23:59:59.999"), graceAccessReason: reason }); // owes, grant expired: to chase
  student({ nextBillingAt: JAN_7, graceAccessUntil: pk("2026-12-31T23:59:59.999") }); // paid December: not pending at all
  // Lapsed to PENDING with an open grant: the grant gives access, so pay later.
  student({ enrolmentState: "PENDING", graceAccessUntil: pk("2026-12-31T23:59:59.999") });
  const counts = await sirahOverviewCounts(dec.start, "direct", now);
  assert.equal(counts.pendingThisMonth, 4, "the total owing is unchanged by grants");
  assert.equal(counts.pendingGraceThisMonth, 2);
  // Once the open grant's date passes it falls back to to chase.
  const later = await sirahOverviewCounts(dec.start, "direct", pk("2027-01-01T00:00:00"));
  assert.equal(later.pendingThisMonth, 4);
  assert.equal(later.pendingGraceThisMonth, 0);
  assert.equal(sirahPendingSplitHint(counts, "December"), "4 owe December - 2 with a pay-later arrangement, 2 to chase");
});

test("Active students counts course access (the classroom rule), not an ACTIVE enrolment", async () => {
  const now = pk("2026-12-16T12:00:00");
  const lapsed = pk("2026-12-16T00:00:00"); // grace ended on the 15th
  student({ nextBillingAt: JAN_7, accessEndsAt: pk("2027-01-16T00:00:00") }); // paid December: in
  student({ enrolmentState: "COMPLETED", nextBillingAt: JAN_7 }); // completed, paid up: in
  fullScholarship(); // full scholarship: in
  // Owes December, locked out, enrolment still ACTIVE: not in.
  student({ accessEndsAt: lapsed });
  student({ accessEndsAt: lapsed, paymentState: "UNPAID" });
  // Owes December with an open pay-later grant: in, despite the lapsed date.
  student({ accessEndsAt: lapsed, graceAccessUntil: pk("2026-12-31T23:59:59.999") });
  // Grant already expired: locked out, not in.
  student({ accessEndsAt: lapsed, graceAccessUntil: pk("2026-12-10T23:59:59.999") });
  // Paused by the renewal sweep, never paid, cancelled, excluded: not in.
  student({ enrolmentState: "PENDING", paymentState: "UNPAID" });
  student({ enrolmentState: "PENDING", paymentState: "UNPAID", paidCount: 0, nextBillingAt: null });
  student({ cancelledAt: new Date(), nextBillingAt: JAN_7 });
  student({ excludedAt: new Date(), excludedBy: "admin:test", nextBillingAt: JAN_7 });

  const counts = await sirahOverviewCounts(dec.start, "direct", now);
  assert.equal(counts.withAccess, 4, "paid, completed, scholarship and the granted student");
  assert.equal(counts.active, 7, "the ACTIVE / COMPLETED enrolment count is unchanged");
  assert.equal(counts.pendingThisMonth, 5);
  assert.equal(counts.pendingGraceThisMonth, 1);
  assert.equal(counts.scholarships, 1);
  const tiles = sirahOverviewTiles({ ...counts, needsReview: 0 }, "December", true);
  assert.equal(tiles[1].label, "Active students");
  assert.equal(tiles[1].value, 4);
  // Once the grant passes, that student drops out of Active students too.
  const later = await sirahOverviewCounts(dec.start, "direct", pk("2027-01-01T00:00:00"));
  assert.equal(later.withAccess, 3);
});

/** Both on-screen sums, for any set of orders. */
function assertAccessAddsUp(c: Awaited<ReturnType<typeof sirahOverviewCounts>>) {
  assert.equal(c.accessPaid + c.accessScholarships + c.accessPayLater + c.accessDue, c.withAccess);
  assert.equal(c.withAccess + c.left + c.lockedOut + c.cancelledNotLeft, c.total);
}

test("a pay-later student paused to PENDING has access, so is in Active; lapsed ones are in no access card", async () => {
  const now = pk("2026-12-30T12:00:00"), lapsed = pk("2026-12-16T00:00:00"), until = pk("2027-01-05T23:59:59.999");
  student({ nextBillingAt: JAN_7 }); // paid, in
  student({ nextBillingAt: JAN_7, accessEndsAt: lapsed }); // reads as paid, but locked out
  fullScholarship(); // in
  fullScholarship({ accessEndsAt: lapsed }); // locked out
  const paused = { enrolmentState: "PENDING", paymentState: "UNPAID", accessEndsAt: lapsed };
  student({ ...paused, graceAccessUntil: until }); // granted, in
  student({ ...paused, paidCount: 0, nextBillingAt: null, graceAccessUntil: until }); // never paid, granted, in
  student(paused); // locked out
  student({ ...paused, graceAccessUntil: pk("2026-12-20T23:59:59.999") }); // grant expired, locked out
  student({ enrolmentState: "CANCELLED", cancelledAt: lapsed }); // left
  student({ cancelledAt: lapsed, accessEndsAt: JAN_7 }); // cancelled, period still running
  // Card failed and stopped, still continuing: a grant opens nothing for a cancelled order.
  student({ ...paused, cancelledAt: lapsed, leftType: "STILL_CONTINUING", method: "STRIPE", paymentState: "FAILED", graceAccessUntil: until });
  const c = await sirahOverviewCounts(dec.start, "direct", now);
  assert.deepEqual(
    [c.total, c.withAccess, c.accessPaid, c.accessScholarships, c.accessPayLater, c.accessDue, c.left, c.lockedOut, c.cancelledNotLeft],
    [11, 4, 1, 1, 2, 0, 1, 4, 2],
  );
  assert.deepEqual([c.paidThisMonth, c.scholarships], [2, 2], "the month figures revenue and Partners use are unchanged");
  assertAccessAddsUp(c);
  const later = await sirahOverviewCounts(dec.start, "direct", pk("2027-01-06T00:00:00"));
  assert.deepEqual([later.withAccess, later.accessPayLater, later.lockedOut], [2, 0, 6], "the grants have ended");
  assertAccessAddsUp(later);
});

test("before the grace day an unpaid student still has access: counted as due, never as paid or pay later", async () => {
  const january = billingMonthWindow(pk("2027-01-10T12:00:00"), C);
  student({ nextBillingAt: JAN_7, accessEndsAt: pk("2027-01-16T00:00:00") });
  student({ nextBillingAt: pk("2027-02-07T00:00:00"), paidCount: 2 });
  const c = await sirahOverviewCounts(january.start, "direct", pk("2027-01-10T12:00:00"));
  assert.deepEqual([c.withAccess, c.accessPaid, c.accessPayLater, c.accessDue], [2, 1, 0, 1]);
  assertAccessAddsUp(c);
});

test("a ledger-plan student whose paid period is current is Active, as the classroom admits them", async () => {
  const now = pk("2026-12-20T12:00:00");
  // paidCount stays at 1 on a ledger plan, so the order's own dates read as lapsed.
  const row = student({ method: "BANK_TRANSFER", accessEndsAt: pk("2026-12-16T00:00:00"), nextBillingAt: JAN_7, currency: "PKR" });
  const without = await sirahOverviewCounts(dec.start, "direct", now);
  assert.deepEqual([without.withAccess, without.lockedOut], [0, 1]);
  const utc = (day: string) => new Date(`${day}T00:00:00Z`);
  const planId = randomUUID();
  table("sirahPaymentPlan").push({ id: planId, orderId: row.id, firstDueAt: utc("2026-12-07"), billingDay: 7, monthlyMinor: 600000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
  const periodId = randomUUID();
  table("sirahPaymentPeriod").push({ id: periodId, planId, periodMonth: "2026-12", arrearsPartMinor: 0, dueAt: utc("2026-12-07"), amountMinor: 600000 });
  table("sirahLedgerPayment").push({ id: randomUUID(), periodId, orderId: row.id, currency: "PKR", amountMinor: 600000, method: "BANK", receivedAt: utc("2026-12-08") });
  const c = await sirahOverviewCounts(dec.start, "direct", now);
  assert.deepEqual([c.withAccess, c.accessPaid, c.lockedOut], [1, 1, 0]);
  assertAccessAddsUp(c);
});
