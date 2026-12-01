import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DEFAULT_SIRAH_CYCLE, planPeriodDue, withinCycleGrace } from "../lib/sirah/billing-cycle";
import { monthlyDueDate, nextMonthlyDue, periodStatus, planDate } from "../lib/sirah/payment-plan-dates";

test("billing days clamp in short months without drifting", () => {
  const january = monthlyDueDate(2024, 0, 31);
  const february = nextMonthlyDue(january, 31);
  assert.equal(february.toISOString().slice(0, 10), "2024-02-29");
  assert.equal(nextMonthlyDue(february, 31).toISOString().slice(0, 10), "2024-03-31");
  assert.equal(monthlyDueDate(2025, 1, 31).toISOString().slice(0, 10), "2025-02-28");
});

test("periods become overdue after the due date and partial payments remain due", () => {
  const due = planDate("2026-03-31");
  assert.equal(periodStatus(due, 5000, 3000, planDate("2026-03-31")), "DUE");
  assert.equal(periodStatus(due, 5000, 3000, planDate("2026-04-01")), "OVERDUE");
  assert.equal(periodStatus(due, 5000, 3000, new Date("2026-03-31T19:00:00.000Z")), "OVERDUE");
  assert.equal(periodStatus(due, 5000, 5000, planDate("2026-04-01")), "PAID");
});

test("invalid dates and billing days are rejected", () => {
  assert.throws(() => planDate("2026-02-30"));
  assert.throws(() => monthlyDueDate(2026, 0, 32));
});

test("plan due dates follow the cohort setting from December 2026 and never move earlier history", () => {
  const due = (value: string, first = false, cycle = DEFAULT_SIRAH_CYCLE) => planPeriodDue(planDate(value), first, cycle).toISOString().slice(0, 10);
  assert.equal(due("2026-11-01", true), "2026-11-01");
  assert.equal(due("2026-11-30"), "2026-11-30");
  assert.equal(due("2026-12-01"), "2026-12-07");
  assert.equal(due("2027-01-20"), "2027-01-07");
  // The days are the cohort's, not constants.
  assert.equal(due("2026-12-01", false, { billingDay: 10, graceDay: 20 }), "2026-12-10");
});
test("a first period is never due before its agreed date, and an earlier one waits for the billing day", () => {
  assert.equal(planPeriodDue(planDate("2026-12-20"), true, DEFAULT_SIRAH_CYCLE).toISOString().slice(0, 10), "2026-12-20");
  assert.equal(planPeriodDue(planDate("2026-12-01"), true, DEFAULT_SIRAH_CYCLE).toISOString().slice(0, 10), "2026-12-07");
});
test("grace runs to the end of the cohort grace day in Pakistan", () => {
  assert.equal(withinCycleGrace(new Date("2026-12-15T18:59:59Z"), DEFAULT_SIRAH_CYCLE), true);
  assert.equal(withinCycleGrace(new Date("2026-12-15T19:00:00Z"), DEFAULT_SIRAH_CYCLE), false);
  assert.equal(withinCycleGrace(new Date("2026-12-18T00:00:00Z"), { billingDay: 10, graceDay: 20 }), true);
});
