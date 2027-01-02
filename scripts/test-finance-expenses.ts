/**
 * Expense categories (services/finance-records.service.ts): a category must be
 * chosen, an existing entry can be edited, and each change is logged.
 * Mocks only; no database is touched. Run with:
 *   npm run test:finance-expenses
 */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { beforeEach, mock } from "node:test";
import type { StaffActor } from "../lib/auth/admin-actor";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
type Row = { id: string; category: string; account: string; label: string; periodMonth: string; amountMinor: number; currency: string; note: string | null };
let rows: Row[] = [];
let logged: { action: string; details: Record<string, unknown> }[] = [];
const tx = { expense: {
  create: async ({ data }: { data: Omit<Row, "id"> }) => { const row = { ...data, id: `e${rows.length + 1}` }; rows.push(row); return row; },
  findUnique: async ({ where }: { where: { id: string } }) => { const row = rows.find(item => item.id === where.id); return row ? { ...row } : null; },
  update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find(row => row.id === where.id)!, data),
} };
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: { $transaction: async (run: (db: typeof tx) => unknown) => run(tx) } } });
mock.module(file("../lib/audit/admin-log.ts"), { namedExports: { recordAdminAction: async (_actor: unknown, entry: (typeof logged)[number]) => { logged.push(entry); } } });

const actor = { role: "SUPER_ADMIN", email: "admin@example.test" } as unknown as StaffActor;
const input = { periodMonth: "2026-12", category: "SALARIES", account: "MANUAL", label: "A. Staff", currency: "GBP", amount: "50", note: "" };
beforeEach(() => { rows = []; logged = []; });

test("recording an expense needs a known category and stores it", async () => {
  const { createExpense } = await import("../services/finance-records.service");
  for (const category of ["", "OTHER", "TEACHER_PAY"]) await assert.rejects(createExpense({ ...input, category }, actor), /Choose a category/);
  for (const account of ["", "AREEJ", "PARTNER"]) await assert.rejects(createExpense({ ...input, account }, actor), /deducted from/);
  assert.equal(rows.length, 0);
  await createExpense(input, actor);
  assert.equal(rows[0].category, "SALARIES");
  assert.equal(logged[0].details.category, "SALARIES");
  assert.equal(rows[0].account, "MANUAL");
  assert.equal(logged[0].details.account, "MANUAL");
});

test("an existing entry is edited with the same checks, and the log keeps before and after", async () => {
  const { updateExpense } = await import("../services/finance-records.service");
  rows = [{ id: "e1", category: "TEACHER_PAY", account: "OTHER", label: "Staff", periodMonth: "2026-11", amountMinor: 4000, currency: "GBP", note: null }];
  await assert.rejects(updateExpense("e1", { ...input, category: "OTHER" }, actor), /Choose a category/);
  await assert.rejects(updateExpense("e1", { ...input, label: " " }, actor), /Enter who was paid/);
  await assert.rejects(updateExpense("e1", { ...input, amount: "0" }, actor), /above zero/);
  await assert.rejects(updateExpense("gone", input, actor), /no longer exists/);
  assert.equal(logged.length, 0);
  await updateExpense("e1", { ...input, note: "December" }, actor);
  await updateExpense("e1", { ...input, note: "December" }, actor); // no change: not logged again
  const after = { periodMonth: "2026-12", category: "SALARIES", account: "MANUAL", label: "A. Staff", currency: "GBP", amountMinor: 5000, note: "December" };
  assert.deepEqual(rows[0], { id: "e1", ...after });
  assert.deepEqual(logged.map(entry => entry.action), ["FINANCE_EXPENSE_EDITED"]);
  assert.deepEqual(logged[0].details, { before: { periodMonth: "2026-11", category: "TEACHER_PAY", account: "OTHER", label: "Staff", currency: "GBP", amountMinor: 4000, note: null }, after });
});

test("changing only the account an entry was deducted from is saved and logged", async () => {
  const { createExpense, updateExpense } = await import("../services/finance-records.service");
  await createExpense({ ...input, account: "OTHER" }, actor);
  await updateExpense("e1", { ...input, account: "STRIPE" }, actor);
  assert.equal(rows[0].account, "STRIPE");
  assert.equal(logged[1].action, "FINANCE_EXPENSE_EDITED");
});
