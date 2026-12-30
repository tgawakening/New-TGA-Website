/** sirah:overview-debug says "All agree." only when it is true, names no one,
 * and writes nothing. In-memory database only. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { defaults, installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
import { SIRAH_SLUG } from "../lib/sirah/catalog";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";

installFakePrisma();
const pk = (iso: string) => new Date(`${iso}+05:00`);
const NOW = pk("2026-12-31T12:00:00"), DEC_7 = pk("2026-12-07T00:00:00"), JAN_7 = pk("2027-01-07T00:00:00");

let check: typeof import("./sirah-overview-check").checkSirahOverview;
before(async () => { ({ checkSirahOverview: check } = await import("./sirah-overview-check")); });

let courseId = "", next = 0;
/** A manual monthly student who has paid December, unless overridden. */
function student(overrides: Row = {}, lastEvent = "FIRST") {
  const user = { id: randomUUID(), fullName: "Private Name", email: "private@example.test" };
  table("user").push(user);
  const row: Row = {
    ...defaults.sirahOrder, id: randomUUID(), userId: user.id, courseId, reference: `REF-${++next}`,
    plan: "MONTHLY", method: "JAZZCASH", currency: "PKR", amountMinor: 300000, totalMinor: 3600000, pricingVersion: "v",
    paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 2, nextBillingAt: JAN_7, partnerCode: null, isTest: false,
    graceAccessUntil: null, graceAccessReason: null, paymentPlan: null, cycleBillingDay: null, cycleGraceDay: null, cycleFirstDueAt: null,
    createdAt: pk("2026-11-01T00:00:00"), updatedAt: NOW, ...overrides,
  };
  table("sirahOrder").push(row);
  table("sirahPaymentEvent").push({ id: randomUUID(), orderId: row.id, kind: lastEvent, provider: row.method, amountMinor: 0, currency: "PKR", createdAt: pk("2026-12-07T12:00:00") });
  return row.reference as string;
}
const stopped = { cancelledAt: pk("2026-12-20T00:00:00"), nextBillingAt: null };
const unpaid = { enrolmentState: "PENDING", paymentState: "UNPAID", nextBillingAt: DEC_7 };

beforeEach(() => {
  tables.clear();
  next = 0;
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG });
  // One of every ordinary shape: 5 Active, 4 Pending, 4 Left.
  student();
  student({ method: "STRIPE", ...stopped, accessEndsAt: JAN_7 }); // no future payments, paid access still open
  student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, paidCount: 0, nextBillingAt: null });
  student({ ...unpaid, graceAccessUntil: JAN_7 });
  student({ plan: "ANNUAL", nextBillingAt: null });
  student(unpaid);
  student({ ...unpaid, paidCount: 0, nextBillingAt: null });
  student({ method: "STRIPE", enrolmentState: "PENDING", paymentState: "FAILED" }, "FAILED");
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "FAILED" }, "FAILED");
  student({ ...stopped, enrolmentState: "CANCELLED" });
  student({ ...stopped, enrolmentState: "CANCELLED", leftType: "LEFT_BY_CHOICE" });
  student({ ...stopped, enrolmentState: "CANCELLED", leftReason: "Moved away" });
  student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "FAILED", leftType: "REMOVED_BY_TGA" }, "FAILED");
  // Not counted.
  student({ excludedAt: NOW }); student({ archivedAt: NOW }); student({ partnerCode: "partner" });
});

/** Reading an unused table registers it empty in the stand-in, which is no write. */
const snapshot = () => JSON.stringify([...tables].filter(([, rows]) => rows.length));

async function run() {
  const lines: string[] = [], stored = snapshot();
  const ok = await check(NOW, (line) => lines.push(line));
  const text = lines.join("\n");
  assert.equal(snapshot(), stored, "nothing is written");
  assert.ok(!/Private Name|private@/.test(text), "no names or emails");
  assert.equal(ok, text.endsWith("\nAll agree."));
  return { ok, text };
}

test("every ordinary shape agrees, and the groups add up", async () => {
  const { ok, text } = await run();
  assert.ok(ok, text);
  assert.match(text, /Total = Active \+ Pending \+ Left: 5 \+ 4 \+ 4 = 13/);
  assert.match(text, /Pending = manual \+ Stripe: 2 \+ 2 = 4/);
});

test("recorded as left but still able to open the course: in two groups", async () => {
  const reference = student({ ...stopped, accessEndsAt: JAN_7, leftType: "LEFT_BY_CHOICE" });
  const { ok, text } = await run();
  assert.equal(ok, false);
  assert.match(text, new RegExp(`In two groups: 1[^]*${reference}  Active and Left`));
  assert.match(text, /MISMATCH  Active: independent 6, Overview 5/);
});

test("no access, not left and nothing owed: in no group", async () => {
  const free = student({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, paidCount: 0, paymentState: "UNPAID", enrolmentState: "PENDING", nextBillingAt: null });
  const lockedOut = student({ accessEndsAt: DEC_7 }); // paid to January, yet shut out
  const { ok, text } = await run();
  assert.equal(ok, false);
  assert.match(text, new RegExp(`In no group: 2[^]*${free}  [^]*${lockedOut}  `));
  assert.match(text, /MISMATCH  Pending: independent 4, Overview 6/);
});

test("a student in the wrong group is named even when Stripe's failure is only in the payment history", async () => {
  const reference = student({ method: "STRIPE", ...stopped, enrolmentState: "CANCELLED", paymentState: "UNPAID" }, "FAILED");
  const { ok, text } = await run();
  assert.equal(ok, false);
  assert.match(text, new RegExp(`${reference}  independent Pending, Overview Left`));
});
