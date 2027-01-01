/**
 * Expense categories (services/finance-records.service.ts): a category must be
 * chosen, an existing expense can be re-tagged, and each change is logged.
 * Mocks only; no database is touched. Run with:
 *   npm run test:finance-expenses
 */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { beforeEach, mock } from "node:test";
import type { StaffActor } from "../lib/auth/admin-actor";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
type Row = { id: string; category: string; label: string; periodMonth: string; amountMinor: number; currency: string };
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
const input = { periodMonth: "2026-12", category: "TEACHER_PAY", label: "Teacher", currency: "GBP", amount: "50", note: "" };
beforeEach(() => { rows = []; logged = []; });

test("recording an expense needs a known category and stores it", async () => {
  const { createExpense } = await import("../services/finance-records.service");
  for (const category of ["", "OTHER", "teacher pay"]) await assert.rejects(createExpense({ ...input, category }, actor), /Choose a category/);
  assert.equal(rows.length, 0);
  await createExpense(input, actor);
  assert.equal(rows[0].category, "TEACHER_PAY");
  assert.equal(logged[0].details.category, "TEACHER_PAY");
});

test("an existing expense is re-tagged, changing nothing else, and the change is logged once", async () => {
  const { setExpenseCategory } = await import("../services/finance-records.service");
  const before = { id: "e1", category: "OPERATING", label: "Teacher", periodMonth: "2026-11", amountMinor: 5000, currency: "GBP" };
  rows = [{ ...before }];
  await assert.rejects(setExpenseCategory("e1", "OTHER", actor), /Choose a category/);
  await assert.rejects(setExpenseCategory("gone", "TEACHER_PAY", actor), /no longer exists/);
  await setExpenseCategory("e1", "TEACHER_PAY", actor);
  await setExpenseCategory("e1", "TEACHER_PAY", actor);
  assert.deepEqual(rows[0], { ...before, category: "TEACHER_PAY" });
  assert.deepEqual(logged.map(entry => [entry.action, entry.details.from, entry.details.to]), [["FINANCE_EXPENSE_CATEGORY_SET", "OPERATING", "TEACHER_PAY"]]);
});
