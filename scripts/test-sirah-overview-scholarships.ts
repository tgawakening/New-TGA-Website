/**
 * Sīrah Overview headline cards: full-scholarship (zero-fee) students owe
 * nothing, so they are never in "<month> pending" (or any paid / pending
 * figure) and are counted only in "Scholarships"; the pending card's month
 * label follows the 7th-based billing cycle. In-memory Prisma stand-in, no
 * database.
 */
import assert from "node:assert/strict";
import test, { before, beforeEach } from "node:test";
import { randomUUID } from "node:crypto";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";
import { DEFAULT_SIRAH_CYCLE as C, billingMonthWindow } from "../lib/sirah/billing-cycle";
import { sirahOverviewTiles } from "../lib/sirah/overview-tiles";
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

test("the four cards are in order and the pending label follows the billing month", () => {
  const counts = { total: 10, pendingThisMonth: 4, needsReview: 1, scholarships: 3 };
  const before = billingMonthWindow(pk("2027-01-06T23:59:59"), C);
  const after = billingMonthWindow(pk("2027-01-07T00:00:00"), C);
  const decTiles = sirahOverviewTiles(counts, before.monthName, true);
  assert.deepEqual(decTiles.map((t) => t.label), ["Total registered", "December pending", "Needs attention", "Scholarships"]);
  assert.equal(decTiles[1].hint, "Active paying students who still owe December");
  assert.equal(decTiles[1].value, 4);
  assert.deepEqual(decTiles[3], { label: "Scholarships", value: 3, hint: "On full scholarship", href: null });
  const janTiles = sirahOverviewTiles(counts, after.monthName, true);
  assert.equal(janTiles[1].label, "January pending");
  assert.equal(janTiles[1].hint, "Active paying students who still owe January");
  // Community leads get no student links.
  assert.ok(sirahOverviewTiles(counts, "December", false).every((t) => t.href === null));
});
