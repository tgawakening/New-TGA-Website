/**
 * Teacher earnings: who may see them, and that the page shows the admin
 * Finance page's own month figures (financeMonthView). Mocks only;
 * no database is touched. Run with:
 *   node --experimental-test-module-mocks --import tsx --test scripts/test-teacher-revenue-access.ts
 */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { beforeEach, mock } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { reportPeriod } from "../lib/sirah/course-revenue-period";
import { compareStatements, DEFAULT_FX_RATES, FINANCE_ADVANCE_NOTE, financeGlance, financeStatement } from "../lib/sirah/finance";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;

let role: string | null = null;
let identity: { id: string; email: string; fullName: string } | null = null;
let hosts: { id: string }[] = [];
let partner = false;
let share: string | null = null;
let schema = true;
let advances: { id: string; zoomHostId: string; amountMinor: number; currency: string; reason: string; occurredOn: Date; createdBy: string; createdAt: Date }[] = [];
let reads = 0;
// Live sessions per host: the teacher-to-cohort assignment.
let sessions: { zoomHostId: string; cohortId: string }[] = [];
// Cohorts assigned to a host for revenue (SirahCohort.revenueHostId), with or without live sessions.
let revenueCohorts: { batchCode: string; revenueHostId: string | null }[] = [];
let cohortColumn = true;
let scopes: (string[] | undefined)[] = [];
let feeScopes: (string[] | undefined)[] = [];
// Months the page asked the finance service for (financeMonthView), and the figures it answers with.
let monthReads: (string | undefined)[] = [];
const noFigures = { collectedGbp: 0, refundsGbp: 0, expensesGbp: 0, teacherPayGbp: 0, pending: { students: 0, gbpPence: 0 }, laterGbp: 0, laterStudents: 0, partnerDueGbp: 0 };
let figures = { ...noFigures };
mock.module("server-only", { namedExports: {} });
mock.module("next/navigation", { namedExports: {
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); },
} });
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => role ? { role } : null } });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/lms/schedule.ts"), { namedExports: { hostsForIdentity: async (who: unknown) => who ? hosts : [] } });
// The page renders inside the AppShell; the frame is presentation only and not under test here.
mock.module(file("../components/app/shell-page.tsx"), { namedExports: {
  loadShell: async () => null,
  ShellPage: ({ children }: { children: unknown }) => children,
  STUDENT_FIRST: [],
  TEACHER_FIRST: [],
} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: { sirahCohort: {
  findMany: async ({ where }: { where: { revenueHostId: { in: string[] } } }) => {
    if (!cohortColumn) throw Object.assign(new Error("The column `revenueHostId` does not exist"), { code: "P2022" });
    return revenueCohorts.filter(row => row.revenueHostId && where.revenueHostId.in.includes(row.revenueHostId)).map(row => ({ batchCode: row.batchCode }));
  },
}, lmsSession: {
  findMany: async ({ where }: { where: { zoomHostId: { in: string[] } } }) =>
    [...new Set(sessions.filter(row => where.zoomHostId.in.includes(row.zoomHostId)).map(row => row.cohortId))].map(cohortId => ({ cohortId })),
}, zoomHost: {
  findMany: async ({ where, select }: { where: { revenuePartner?: boolean; id?: { in: string[] } }; select: Record<string, boolean> }) => {
    const rows = partner ? (where.id ? hosts.filter(host => where.id!.in.includes(host.id)) : [{ id: "host_1" }]) : [];
    return rows.map(host => ({ id: host.id, email: "teacher@example.test", ...(select.revenueSharePercent ? { revenueSharePercent: share } : {}) }));
  },
} } } });
mock.module(file("../services/teacher-advances.service.ts"), { namedExports: {
  teacherRevenueSchemaAvailable: async () => schema,
  teacherAdvanceHistory: async (ids: string[]) => schema ? advances.filter(entry => ids.includes(entry.zoomHostId)) : [],
} });
mock.module(file("../services/sirah-fee-month.service.ts"), { namedExports: { sirahFeeMonthTotals: async (_now: Date, _partner: string, scope?: { cohorts: string[] }) => {
  feeScopes.push(scope?.cohorts);
  return { monthName: "December", start: new Date("2026-12-06T19:00:00Z"), end: new Date("2027-01-06T19:00:00Z"), currencies: [
    { currency: "PKR", paidStudents: 3, collectedMinor: 1500000, refundedMinor: 0, pendingStudents: 1, outstandingMinor: 500000, tgaNetMinor: 1500000, sources: [{ partnerCode: null }],
      methods: [{ method: "JAZZCASH", paidStudents: 3, collectedMinor: 1500000, refundedMinor: 0, pendingStudents: 1, outstandingMinor: 500000 }] },
  ] };
} } });
mock.module(file("../services/course-revenue.service.ts"), { namedExports: { courseRevenueReport: async (_period: unknown, scope?: { cohorts: string[] }) => {
  reads++;
  scopes.push(scope?.cohorts);
  return { programs: [
    { id: "course:legacy", title: "Legacy", received: [{ currency: "GBP", amountMinor: 999900 }], refunds: [], ambiguous: [], undatedRefunds: 0 },
    { id: "course:sirah", title: "Sīrah", received: [{ currency: "GBP", amountMinor: 100000 }, { currency: "PKR", amountMinor: 5000000 }], refunds: [{ currency: "GBP", amountMinor: 20000 }], ambiguous: [], undatedRefunds: 0,
      methods: [{ currency: "GBP", method: "STRIPE", amountMinor: 100000 }, { currency: "PKR", method: "JAZZCASH", amountMinor: 3000000 }, { currency: "PKR", method: "BANK_TRANSFER", amountMinor: 2000000 }] },
  ] };
} } });

const financeMonthView = async (month: string | undefined) => {
    reads++;
    monthReads.push(month);
    const window = { start: new Date("2026-11-06T19:00:00Z"), end: new Date("2026-12-06T19:00:00Z"), current: "2026-12", cycle: { billingDay: 7, graceDay: 15 } };
    const period = { ...reportPeriod(month), ...window };
    const glance = financeGlance({
      label: period.label, collectedGbp: figures.collectedGbp, refundsGbp: figures.refundsGbp, rates: DEFAULT_FX_RATES,
      expenses: [{ currency: "GBP", amountMinor: figures.expensesGbp - figures.teacherPayGbp, category: "OPERATING" }, { currency: "GBP", amountMinor: figures.teacherPayGbp, category: "TEACHER_PAY" }],
      owed: { pending: figures.pending, comingLater: { students: figures.laterStudents, gbpPence: figures.laterGbp } },
      partnerDue: { dueGbpPence: figures.partnerDueGbp, partners: ["Partner A"] },
    });
    return {
      period, glance, expenses: [], unconverted: [],
      collected: { gbpPence: figures.collectedGbp, accounts: {}, students: 1, unconverted: [] },
      report: { period, rates: DEFAULT_FX_RATES, accounts: [], gbp: { recognised: 0, refunds: figures.refundsGbp, advanceHeld: 0 }, records: { manualRefunds: [], remittances: [], upcomingRemittances: [] } },
    };
};
mock.module(file("../services/finance.service.ts"), { namedExports: {
  financePeriod: (value: string | undefined, now?: Date) => reportPeriod(value === "all" ? undefined : value, now),
  financeRevenuePartners: async () => [{ id: "host_1", email: "teacher@example.test", percent: 70 }],
  financePendingExpected: async () => ({ pending: { students: 0, stripeGbpPence: 0, stripe: [], manual: [] }, expected: { students: 0, stripeGbpPence: 0, stripe: [], manual: [] }, committed: [], unconverted: [] }),
  financeMonthView,
  // The admin page's statement: here the month before is the same month with no figures.
  financeMonthComparison: async (month: string | undefined) => {
    const view = await financeMonthView(month);
    const statement = financeStatement({ glance: view.glance, collectedStudents: 1, partnerRemittedGbp: 0, partners: view.glance.comingLater.partners });
    const empty = financeGlance({ label: "October 2026", collectedGbp: 0, refundsGbp: 0, expenses: [], owed: { pending: { students: 0, gbpPence: 0 }, comingLater: { students: 0, gbpPence: 0 } }, partnerDue: { dueGbpPence: 0, partners: [] }, rates: DEFAULT_FX_RATES });
    const previous = financeStatement({ glance: empty, collectedStudents: 0, partnerRemittedGbp: 0, partners: [] });
    return { view, statement, previous, previousLabel: "October 2026", comparison: compareStatements({ statement, students: [] }, { statement: previous, students: [] }), unconverted: [] };
  },
} });
// The admin Finance page, for comparison: its access check and record forms are not under test.
mock.module(file("../lib/sirah/finance-access.ts"), { namedExports: { requireFinanceAccess: async () => ({ role: "SUPER_ADMIN", roleLabel: "Super Admin" }) } });
mock.module(file("../app/admin/sirah/(workspace)/finance/actions.ts"), { namedExports: Object.fromEntries(
  ["addExpense", "changeExpenseCategory", "addManualRefund", "addPartnerRemittance", "payPartnerRemittance", "removeExpense", "removeManualRefund", "removePartnerRemittance", "updateFxRates", "sendManualRefund"].map(name => [name, async () => {}]),
) });

beforeEach(() => { monthReads = []; figures = { ...noFigures }; role = null; identity = null; hosts = []; partner = false; share = null; schema = true; advances = []; reads = 0; sessions = []; revenueCohorts = []; cohortColumn = true; scopes = []; feeScopes = []; });
const page = async (query: { period?: string } = {}) => (await import("../app/seerah/classroom/teaching/revenue/page")).default({ searchParams: Promise.resolve(query) });

test("signed-out visitors are sent to sign in and nothing is read", async () => {
  await assert.rejects(page(), /REDIRECT:\/login/);
  assert.equal(reads, 0);
});

test("managers, community leads, students and non-partner hosts cannot read earnings", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" };
  for (const forbidden of [null, "MANAGER", "COMMUNITY_LEAD"]) {
    role = forbidden;
    await assert.rejects(page(), /NOT_FOUND/);
  }
  role = null; hosts = [{ id: "host_1" }]; partner = false;
  await assert.rejects(page(), /NOT_FOUND/);
  assert.equal(reads, 0);
});

test("the Super Admin and a revenue-partner host get the real page; a chosen month reads that month", async () => {
  const { ComingSoon } = await import("../components/app/coming-soon");
  const shows = async (query = {}) => ((await page(query)) as { props: { children: { type: unknown } } }).props.children.type === ComingSoon;
  sessions = [{ zoomHostId: "host_1", cohortId: "SIRAH-2026" }, { zoomHostId: "host_2", cohortId: "OTHER-COHORT" }];
  role = "SUPER_ADMIN"; partner = true;
  assert.equal(await shows(), false); assert.equal(reads, 1);
  role = null; identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }];
  assert.equal(await shows(), false); assert.equal(reads, 2);
  // A past month reads that month; the old course-wide report is never read.
  await page({ period: "2026-11" });
  assert.equal(monthReads.at(-1), "2026-11");
  assert.deepEqual(scopes, []);
  // A Super Admin who also teaches keeps the real page.
  role = "SUPER_ADMIN";
  assert.equal(await shows(), false);
});

test("a revenue-partner host with no assigned classes reads no revenue at all (no fallback to every cohort)", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  sessions = [{ zoomHostId: "someone_else", cohortId: "SIRAH-2026" }];
  await page();
  assert.equal(reads, 0);
  assert.equal(feeScopes.length, 0);
});

/** The rendered page as plain text. */
const textOf = (node: unknown) => renderToStaticMarkup(node as ReactElement).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

test("a cohort assigned for revenue counts without any live sessions, merged with session cohorts by batch code", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }, { batchCode: "OTHER-COHORT", revenueHostId: "host_2" }, { batchCode: "UNASSIGNED", revenueHostId: null }];
  await page();
  assert.equal(reads, 1);
  // Session cohorts still count, and a cohort reached both ways is read once.
  sessions = [{ zoomHostId: "host_1", cohortId: "SIRAH-2026" }, { zoomHostId: "host_1", cohortId: "SIRAH-2025" }, { zoomHostId: "host_2", cohortId: "OTHER-COHORT" }];
  const { teacherEarningsCohorts } = await import("../services/teacher-earnings.service");
  assert.deepEqual(await teacherEarningsCohorts(["host_1"]), ["SIRAH-2025", "SIRAH-2026"]);
  assert.deepEqual(await teacherEarningsCohorts([]), []);
  // Before the column's migration has run, the session cohorts alone are used.
  cohortColumn = false;
  assert.deepEqual(await teacherEarningsCohorts(["host_1"]), ["SIRAH-2025", "SIRAH-2026"]);
});

test("an assigned cohort with nothing earned in the month shows the normal layout at £0.00, not the no-classes message", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }];
  const assigned = textOf(await page({ period: "2026-11" }));
  assert.ok(assigned.includes("Net for November"));
  assert.ok(assigned.includes("£0.00"));
  assert.ok(!assigned.includes("No course cohort is assigned"));
  // Only a host with no cohort at all gets the message, and nothing is read.
  revenueCohorts = [];
  const reads0 = reads;
  const none = textOf(await page({ period: "2026-11" }));
  assert.ok(none.includes("No course cohort is assigned"));
  assert.equal(reads, reads0);
});

test("the teacher page and the admin Finance page show the same at a glance panel, figure for figure", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }];
  figures = { collectedGbp: 106619, refundsGbp: 32389, expensesGbp: 1250, teacherPayGbp: 1000, pending: { students: 3, gbpPence: 4501 }, laterGbp: 2000, laterStudents: 1, partnerDueGbp: 6243 };
  const teacher = textOf(await page({ period: "2026-11" }));
  const adminPage = (await import("../app/admin/sirah/(workspace)/finance/page")).default;
  const admin = textOf(await adminPage({ searchParams: Promise.resolve({ period: "2026-11" }) }));
  const panel = (text: string) => {
    const from = text.indexOf("Net for November"), to = text.indexOf(FINANCE_ADVANCE_NOTE, from);
    assert.ok(from >= 0 && to > from);
    return text.slice(from, to).replace(" — yours to spend", "");
  };
  // Only the admin page shows operating costs and teacher pay apart; the totals are the same.
  const split = "− Operating expenses (November) −£2.50 − Teacher pay (November) −£10.00";
  assert.ok(panel(admin).includes(split));
  assert.ok(!teacher.includes("Teacher pay") && !teacher.includes("TGA net"));
  assert.equal(panel(teacher), panel(admin).replace(split, "− Expenses (November) −£12.50"));
  // The whole month: 1,066.19 − 323.89 − 12.50, with no share applied.
  for (const piece of ["Net for November £729.80", "Collected for November £1,066.19", "− Refunds (November) −£323.89", "− Expenses (November) −£12.50", "= Net for November £729.80",
    "Pending £45.01 Owe for this month, not paid yet (3 students).", "Coming later £82.43 Pay-later students (1) £20.00 Partner A share £62.43 = Coming later £82.43 Not counted as pending."])
    assert.ok(panel(teacher).includes(piece), piece);
  // The statement: 1,066.19 + 45.01 + 20.00 + 62.43, less refunds and operating costs, then teacher pay.
  const statement = admin.slice(admin.indexOf("Monthly statement"), admin.indexOf("Net for November"));
  const order = ["Gross", "£1,193.63", "Partner share (Partner A)", "£62.43", "− Refunds", "−£323.89", "− Operating expenses", "−£2.50", "= Net before teacher", "£867.24", "− Teacher pay", "−£10.00", "= TGA net", "£857.24", "Where the Gross difference came from", FINANCE_ADVANCE_NOTE];
  order.reduce((from, piece) => { const at = statement.indexOf(piece, from); assert.ok(at >= 0, piece); return at; }, 0);
  assert.ok(!admin.includes("Advance recovered") && !admin.includes("Payable to teacher"));
});

test("a null share falls back to the single 70% default and never throws", async () => {
  const { resolveSharePercent, DEFAULT_REVENUE_SHARE_PERCENT, SIRAH_TEACHER_SHARE_PERCENT } = await import("../lib/lms/teacher-earnings");
  assert.equal(DEFAULT_REVENUE_SHARE_PERCENT, 70);
  assert.equal(SIRAH_TEACHER_SHARE_PERCENT, DEFAULT_REVENUE_SHARE_PERCENT);
  assert.equal(resolveSharePercent(null), 70);
  assert.equal(resolveSharePercent(undefined), 70);
  assert.equal(resolveSharePercent("70.00"), 70);
});

test("a host's stored share is read from their own host record", async () => {
  const { teacherEarningsAccess } = await import("../services/teacher-earnings.service");
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true; share = "60.00";
  const access = await teacherEarningsAccess(identity);
  assert.equal(access.allowed, true);
  assert.deepEqual(access.hosts, [{ id: "host_1", email: "teacher@example.test", percent: 60, customShare: true }]);
});

test("before the migration is applied, the default share is used", async () => {
  const { teacherEarningsAccess } = await import("../services/teacher-earnings.service");
  role = "SUPER_ADMIN"; partner = true; share = "60.00"; schema = false;
  const access = await teacherEarningsAccess(null);
  assert.deepEqual(access.hosts, [{ id: "host_1", email: "teacher@example.test", percent: 70, customShare: false }]);
});

test("a recorded advance changes nothing on the teacher page: only the note mentions it, and no share is shown", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }];
  figures = { ...noFigures, collectedGbp: 80000 };
  const before = textOf(await page({ period: "2026-11" }));
  const at = new Date("2026-11-28T00:00:00Z");
  advances = [{ id: "a1", zoomHostId: "host_1", amountMinor: 30000, currency: "GBP", reason: "Advance given at the start of the course", occurredOn: at, createdBy: "admin@example.test", createdAt: at }];
  const after = textOf(await page({ period: "2026-11" }));
  assert.equal(after, before);
  assert.ok(after.includes(FINANCE_ADVANCE_NOTE));
  const rest = after.replace(FINANCE_ADVANCE_NOTE, "");
  for (const gone of ["dvance", "70%", "Your share", "Payable", "To date", "recover", "£560.00"]) assert.ok(!rest.includes(gone), gone);
  // Read only through the Finance engine: the old course report and fee-month totals are never read.
  assert.deepEqual(scopes, []);
  assert.deepEqual(feeScopes, []);
});

test("share input accepts 0 to 100 with up to two decimals; empty clears it", async () => {
  const { parseSharePercent, resolveSharePercent } = await import("../lib/lms/teacher-earnings");
  assert.deepEqual(parseSharePercent(""), { ok: true, value: null });
  assert.deepEqual(parseSharePercent(" 70 "), { ok: true, value: "70.00" });
  assert.deepEqual(parseSharePercent("62.5"), { ok: true, value: "62.50" });
  assert.deepEqual(parseSharePercent("100"), { ok: true, value: "100.00" });
  for (const bad of ["101", "-1", "70.555", "abc", "1e2"]) assert.equal(parseSharePercent(bad).ok, false, bad);
  assert.equal(resolveSharePercent(null), 70);
  assert.equal(resolveSharePercent("62.50"), 62.5);
});

test("outstanding advances sum the ledger per currency and drop settled currencies", async () => {
  const { outstandingAdvances } = await import("../lib/lms/teacher-earnings");
  assert.deepEqual(outstandingAdvances([
    { currency: "GBP", amountMinor: 30000 }, { currency: "GBP", amountMinor: -30000 },
    { currency: "PKR", amountMinor: 500000 }, { currency: "PKR", amountMinor: -100000 },
  ]), [{ currency: "PKR", amountMinor: 400000 }]);
});
