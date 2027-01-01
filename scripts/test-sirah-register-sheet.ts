/* Sīrah register sheet sync: rows, fee status and the write plan, then the
 * whole sync against an in-memory sheet. No database or Google API is used.
 * The key guarantee: the managers' columns P..U are never written or cleared.
 *   npm run test:sirah-register-sheet */
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  planRegisterSync,
  registerFeeStatus,
  registerRow,
  REGISTER_NOT_IN_PANEL,
  type RegisterOrder,
} from "../lib/sirah/register-sheet-rows";
import { SCHOLARSHIP_ORDER_VERSION } from "../lib/sirah/scholarship-application";
import { formatSirahMoney } from "../lib/sirah/catalog";

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;

// 10 Dec 2026, 12:00 Pakistan time.
const NOW = new Date("2026-12-10T07:00:00Z");
const DEC_7 = new Date("2026-12-06T19:00:00Z");
const JAN_7 = new Date("2027-01-06T19:00:00Z");

function order(over: Partial<RegisterOrder> & { email?: string; name?: string } = {}): RegisterOrder {
  const { email = "a@example.com", name = "Amina", ...rest } = over;
  return {
    createdAt: new Date("2026-11-01T00:00:00Z"),
    countryName: "Pakistan",
    phoneE164: "+923001234567",
    plan: "MONTHLY",
    method: "BANK_TRANSFER",
    currency: "PKR",
    amountMinor: 300000,
    paidMinor: 600000,
    refundedMinor: 0,
    paidCount: 2,
    pricingVersion: "v3",
    paymentState: "PAID",
    enrolmentState: "ACTIVE",
    nextBillingAt: JAN_7,
    cancelledAt: null, accessEndsAt: null, leftType: null, leftReason: null,
    hasMonthlyPlan: false, owedMonth: null, planPaidTo: null,
    events: [],
    user: { fullName: name, email },
    ...rest,
  };
}

test("fee status follows the rules in order", () => {
  assert.equal(registerFeeStatus(order({ pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0 }), NOW), "Scholarship (free)");
  assert.equal(registerFeeStatus(order({ enrolmentState: "CANCELLED" }), NOW), "Cancelled / refunded");
  assert.equal(registerFeeStatus(order({ method: null, plan: "ANNUAL", nextBillingAt: null }), NOW), "Annual (no monthly fee)");
  assert.equal(registerFeeStatus(order({ method: "STRIPE", paymentState: "FAILED" }), NOW), "Card declined");
  assert.equal(registerFeeStatus(order({ paymentState: "AWAITING_REVIEW" }), NOW), "Receipt under review");
  assert.equal(registerFeeStatus(order(), NOW), "Up to date");
  assert.equal(registerFeeStatus(order({ nextBillingAt: DEC_7 }), NOW), "December pending");
  // Paid from an earlier month only: owes, whatever the date or payment flag says.
  assert.equal(registerFeeStatus(order({ owedMonth: "December" }), NOW), "December pending");
  assert.equal(registerFeeStatus(order({ owedMonth: "December", nextBillingAt: null, hasMonthlyPlan: true }), NOW), "December pending");
  // Never paid still owes its first month, even before the due date.
  assert.equal(registerFeeStatus(order({ paidCount: 0, nextBillingAt: JAN_7 }), NOW), "January pending");
  // Due exactly now is pending (same as the panel pill).
  assert.equal(registerFeeStatus(order({ nextBillingAt: NOW }), NOW), "December pending");
});

test("fee status without a billing date reads like the panel pill", () => {
  assert.equal(registerFeeStatus(order({ nextBillingAt: null }), NOW), "Completed");
  assert.equal(registerFeeStatus(order({ nextBillingAt: null, hasMonthlyPlan: true }), NOW), "Payment received");
  assert.equal(registerFeeStatus(order({ nextBillingAt: null, paymentState: "UNPAID", paidMinor: 0 }), NOW), "Pending payment");
  assert.equal(registerFeeStatus(order({ nextBillingAt: null, refundedMinor: 300000 }), NOW), `Partially refunded, ${formatSirahMoney(300000, "PKR")} of 6,000.00`);
});

test("row A..O: 15 cells, money in currency units, refunds as the CSV counts them", () => {
  const row = registerRow(order({ refundedMinor: 100000, events: [{ kind: "REFUND_PENDING", amountMinor: 50000 }] }), NOW);
  assert.equal(row.length, 15);
  assert.deepEqual(row, [
    "Amina", "Pakistan", "a@example.com", "+923001234567", "MONTHLY", "Bank transfer (manual)", "PKR",
    3000, 6000, 1500, 4500, 2, "Up to date", "PAID", "ACTIVE",
  ]);
  assert.equal(registerRow(order({ currency: "KWD", amountMinor: 12500 }), NOW)[7], 12.5);
  assert.equal(registerRow(order({ method: null }), NOW)[5], "-");
  assert.equal(registerRow(order({ method: "STRIPE" }), NOW)[5], "Card (Stripe)");
  assert.equal(registerRow(order({ method: "JAZZCASH" }), NOW)[5], "JazzCash (manual)");
  assert.equal(registerRow(order({ method: "EASYPAISA" }), NOW)[5], "EasyPaisa (manual)");
});

test("plan: update by email, append new, flag missing, only A..O or M", () => {
  const orders = [
    order({ email: "a@example.com" }),
    order({ email: "new@example.com", name: "New" }),
  ];
  const columnC = ["Email", "  A@Example.com ", "", "gone@example.com"];
  const plan = planRegisterSync(orders, columnC, NOW, "Months paid (est)");
  assert.deepEqual(plan.data.map((entry) => entry.range), ["Students!L1", "Students!A2:O2", "Students!M4"]);
  assert.deepEqual(plan.data[2].values, [[REGISTER_NOT_IN_PANEL]]);
  assert.equal(plan.append.length, 1);
  assert.equal(plan.append[0][2], "new@example.com");
  assert.deepEqual({ updated: plan.updated, appended: plan.appended, flagged: plan.flagged }, { updated: 1, appended: 1, flagged: 1 });
  for (const { range } of plan.data) assert.match(range, /^Students!(A\d+:O\d+|M\d+|L1)$/);
  // Header already renamed: left alone.
  assert.ok(!planRegisterSync(orders, columnC, NOW, "Months paid").data.some((entry) => entry.range === "Students!L1"));
});

test("plan: a student with several orders is synced from the live, newest one", () => {
  const cancelled = order({ enrolmentState: "CANCELLED", createdAt: new Date("2026-12-01T00:00:00Z") });
  const live = order({ paidCount: 3 });
  const plan = planRegisterSync([cancelled, live], ["Email", "a@example.com"], NOW);
  assert.equal(plan.data[0].values[0][11], 3);
  assert.equal(plan.appended, 0);
});

/* ---------- Whole sync against an in-memory sheet ---------- */

type Grid = string[][];
const COLS = "ABCDEFGHIJKLMNOPQRSTU";
const col = (letter: string) => COLS.indexOf(letter);
function parse(range: string) {
  const match = /^Students!([A-U])(\d*)(?::([A-U])(\d*))?$/.exec(range);
  assert.ok(match, `unexpected range ${range}`);
  const [, c1, r1, c2, r2] = match;
  return { c1: col(c1), r1: r1 ? Number(r1) : null, c2: col(c2 ?? c1), r2: r2 ? Number(r2) : r1 ? Number(r1) : null };
}

let grid: Grid;
const writes: string[] = [];
const fakeSheets = {
  spreadsheets: {
    values: {
      batchGet: async ({ ranges }: { ranges: string[] }) => ({
        data: {
          valueRanges: ranges.map((range) => {
            const { c1, r1 } = parse(range);
            const rows = r1 ? [grid[r1 - 1]] : grid;
            return { values: [rows.map((row) => row?.[c1] ?? "")] };
          }),
        },
      }),
      batchUpdate: async ({ requestBody }: { requestBody: { valueInputOption: string; data: { range: string; values: (string | number)[][] }[] } }) => {
        assert.equal(requestBody.valueInputOption, "RAW");
        for (const { range, values } of requestBody.data) {
          writes.push(range);
          const { c1, r1, c2 } = parse(range);
          assert.ok(c2 <= col("O"), `wrote past O: ${range}`);
          values[0].forEach((value, i) => { grid[r1! - 1][c1 + i] = String(value); });
        }
        return {};
      },
      append: async ({ range, valueInputOption, insertDataOption, requestBody }: { range: string; valueInputOption: string; insertDataOption: string; requestBody: { values: (string | number)[][] } }) => {
        assert.equal(range, "Students!A:O");
        assert.equal(valueInputOption, "RAW");
        assert.equal(insertDataOption, "INSERT_ROWS");
        writes.push(range);
        for (const values of requestBody.values) {
          assert.equal(values.length, 15);
          grid.push([...values.map(String), "", "", "", "", "", ""]);
        }
        return {};
      },
    },
  },
};

let sync: typeof import("../services/sirah-register-sync.service").syncRegisterSheet;
before(async () => {
  mock.module("server-only", { namedExports: {} });
  mock.module(file("../lib/sirah/register-sheet.ts"), {
    namedExports: {
      registerSheetConfig: () => ({ sheetId: "sheet", email: "sa@example.com", privateKey: "key" }),
      registerSheetsClient: () => { throw new Error("tests pass a fake client"); },
    },
  });
  mock.module(file("../services/sirah-admin.service.ts"), {
    namedExports: { sirahAdminOrderWhere: async () => ({ where: {} }) },
  });
  mock.module(file("../services/sirah-registration.service.ts"), {
    namedExports: { SirahError: class extends Error { constructor(message: string, public status = 400) { super(message); } } },
  });
  mock.module(file("../lib/prisma.ts"), {
    namedExports: {
      prisma: {
        sirahOrder: {
          findMany: async () => [
            { id: "o1", ...order({ email: "a@example.com", nextBillingAt: DEC_7 }) },
            { id: "o2", ...order({ email: "new@example.com", name: "New" }) },
          ],
        },
        sirahPaymentPlan: { findMany: async () => [] },
        sirahCohort: { findUnique: async () => null },
      },
    },
  });
  ({ syncRegisterSheet: sync } = await import("../services/sirah-register-sync.service"));
});

test("sync updates A..O, appends, flags, and leaves P..U exactly as they were", async () => {
  const header = ["Name", "Country", "Email", "Phone", "Plan", "Method", "Currency", "Monthly fee", "Total paid", "Refunded", "Net received", "Months paid (est)", "Fee status", "Panel status (raw)", "Enrolment", "Contact status", "Contacted by", "Date contacted", "Student response/notes", "Expected pay date", "Expected amount"];
  const managerA = ["Called", "Huda", "2026-12-09", "Will pay Friday", "2026-12-12", "3000"];
  const managerGone = ["Left course", "Huda", "2026-11-30", "Moved abroad", "", ""];
  grid = [
    header,
    ["Old name", "PK", "a@example.com", "", "", "", "", "", "", "", "", "1", "stale", "", "", ...managerA],
    ["Gone", "PK", "gone@example.com", "", "", "", "", "", "", "", "", "", "", "", "", ...managerGone],
  ];
  const result = await sync(fakeSheets as never);
  assert.deepEqual(result, { updated: 1, appended: 1, flagged: 1 });
  assert.equal(grid[0][col("L")], "Months paid");
  assert.equal(grid[1][col("A")], "Amina");
  assert.equal(grid[1][col("M")], "December pending");
  assert.deepEqual(grid[1].slice(col("P")), managerA);
  assert.equal(grid[2][col("M")], REGISTER_NOT_IN_PANEL);
  assert.equal(grid[2][col("A")], "Gone");
  assert.deepEqual(grid[2].slice(col("P")), managerGone);
  assert.equal(grid[3][col("C")], "new@example.com");
  assert.deepEqual(grid[3].slice(col("P")), ["", "", "", "", "", ""]);
  assert.deepEqual(grid[0].slice(col("P")), header.slice(col("P")));
  assert.ok(writes.every((range) => /^Students!(A\d+:O\d+|M\d+|L1|A:O)$/.test(range)));
});
