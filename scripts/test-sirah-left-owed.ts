import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { installFakePrisma, defaults, table, tables, type Row } from "./fixtures/fake-prisma";
import { registerFeeStatus, registerOrdersByEmail } from "../lib/sirah/register-sheet-rows";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";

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
  { paymentState: "FAILED", method: "STRIPE" },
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

test("a still-continuing student has not left, so what they owe counts again", async () => {
  const [cancelled, lapsed] = Object.values(LEFT).map((state) => student({ paymentState: "FAILED", method: "STRIPE", nextBillingAt: null, ...state }));
  assert.equal((await finance.financePendingExpected(NOW)).pending.students, 0);
  cancelled.leftType = lapsed.leftType = "STILL_CONTINUING";
  assert.equal((await finance.financePendingExpected(NOW)).pending.students, 2);
  assert.equal((await finance.financeMonthOwed(await finance.financePeriod(undefined, NOW), NOW)).pending.students, 2);
  assert.equal((await group.sirahOverviewCounts(DEC_7, "direct", NOW)).pending, 1, "the PENDING one");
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
