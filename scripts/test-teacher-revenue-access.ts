/**
 * Teacher earnings: who may see them, and that the page reads only the
 * Finance engine (teacherOwnShare). Mocks only;
 * no database is touched. Run with:
 *   node --experimental-test-module-mocks --import tsx --test scripts/test-teacher-revenue-access.ts
 */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { beforeEach, mock } from "node:test";
import { reportPeriod } from "../lib/sirah/course-revenue-period";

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
// Hosts and months the page asked the finance service for (teacherOwnShare).
let ownReads: { host: string; month: string | undefined }[] = [];
let ownShare = { percent: 70, shareGbp: 0, advanceAppliedGbp: 0, advanceRemainingGbp: 0, payableGbp: 0, toDate: { earnedGbp: 0, advanceGivenGbp: 0, advanceRecoveredGbp: 0, advanceRemainingGbp: 0 } };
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

mock.module(file("../services/finance.service.ts"), { namedExports: {
  financePeriod: (value: string | undefined, now?: Date) => reportPeriod(value === "all" ? undefined : value, now),
  teacherOwnShare: async (month: string | undefined, host: { id: string }) => {
    reads++;
    ownReads.push({ host: host.id, month });
    return { period: reportPeriod(month), ...ownShare };
  },
} });

beforeEach(() => { ownReads = []; ownShare = { percent: 70, shareGbp: 0, advanceAppliedGbp: 0, advanceRemainingGbp: 0, payableGbp: 0, toDate: { earnedGbp: 0, advanceGivenGbp: 0, advanceRecoveredGbp: 0, advanceRemainingGbp: 0 } }; role = null; identity = null; hosts = []; partner = false; share = null; schema = true; advances = []; reads = 0; sessions = []; revenueCohorts = []; cohortColumn = true; scopes = []; feeScopes = []; });
const page = async (query: { period?: string; host?: string } = {}) => (await import("../app/seerah/classroom/teaching/revenue/page")).default({ searchParams: Promise.resolve(query) });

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

test("the Super Admin and a revenue-partner host get the real page; reads are scoped to the host's own cohorts", async () => {
  const { ComingSoon } = await import("../components/app/coming-soon");
  const shows = async (query = {}) => ((await page(query)) as { props: { children: { type: unknown } } }).props.children.type === ComingSoon;
  sessions = [{ zoomHostId: "host_1", cohortId: "SIRAH-2026" }, { zoomHostId: "host_2", cohortId: "OTHER-COHORT" }];
  role = "SUPER_ADMIN"; partner = true;
  assert.equal(await shows(), false); assert.equal(reads, 1);
  assert.deepEqual(ownReads.map(item => item.host), ["host_1"]);
  role = null; identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }];
  assert.equal(await shows(), false); assert.equal(reads, 2);
  // A teacher cannot ask for another teacher's host: the parameter is ignored and their own share is read.
  await page({ host: "host_2" });
  assert.equal(ownReads.at(-1)!.host, "host_1");
  assert.ok(!ownReads.some(item => item.host === "host_2"));
  // A past month reads that month; the old course-wide report is never read.
  await page({ period: "2026-11" });
  assert.equal(ownReads.at(-1)!.month, "2026-11");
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

/** Every string rendered in a server element tree, and every component type in it. */
function walk(node: unknown, out: { text: string[]; types: unknown[] } = { text: [], types: [] }) {
  if (typeof node === "string" || typeof node === "number") out.text.push(String(node));
  else if (Array.isArray(node)) node.forEach(child => walk(child, out));
  else if (node && typeof node === "object" && "props" in node) {
    out.types.push((node as unknown as { type: unknown }).type);
    walk((node as { props: { children?: unknown } }).props.children, out);
  }
  return out;
}

test("a cohort assigned for revenue counts without any live sessions, merged with session cohorts by batch code", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }, { batchCode: "OTHER-COHORT", revenueHostId: "host_2" }, { batchCode: "UNASSIGNED", revenueHostId: null }];
  await page();
  assert.deepEqual(ownReads.map(item => item.host), ["host_1"]);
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
  const assigned = walk(await page({ period: "2026-11" })).text.join(" ");
  assert.ok(assigned.includes("Payable for"));
  assert.ok(assigned.includes("£0.00"));
  assert.ok(!assigned.includes("No course cohort is assigned"));
  // Only a host with no cohort at all gets the message, and nothing is read.
  revenueCohorts = [];
  const reads0 = reads;
  const none = walk(await page({ period: "2026-11" })).text.join(" ");
  assert.ok(none.includes("No course cohort is assigned"));
  assert.equal(reads, reads0);
});

test("the teacher sees only their own share and advance: no revenue totals, refunds, expenses, partner money or the other share", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }];
  ownShare = { percent: 70, shareGbp: 56000, advanceAppliedGbp: 20000, advanceRemainingGbp: 0, payableGbp: 36000, toDate: { earnedGbp: 91000, advanceGivenGbp: 30000, advanceRecoveredGbp: 30000, advanceRemainingGbp: 0 } };
  const text = walk(await page({ period: "2026-11" })).text.join(" ");
  assert.ok(text.includes("£560.00"));
  assert.ok(text.includes("£200.00"));
  assert.ok(text.includes("£360.00"));
  // The to-date summary: total earned and the advance recovery, GBP only.
  assert.ok(text.includes("Total earned to date"));
  assert.ok(text.includes("£910.00"));
  assert.ok(text.includes("Recovered so far"));
  assert.ok(text.includes("Still to recover"));
  assert.ok(text.includes("£300.00"));
  for (const hidden of ["Recognised", "recognised", "Expense", "expense", "30%", "Refund", "refund", "Partner", "partner", "Stripe", "Areej"])
    assert.ok(!text.includes(hidden), hidden);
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

test("the month reads as the Finance at a glance: Payable first, then share, advance recovered and payable; the advance note stays", async () => {
  identity = { id: "u1", email: "teacher@example.test", fullName: "Teacher" }; hosts = [{ id: "host_1" }]; partner = true;
  revenueCohorts = [{ batchCode: "SIRAH-2026", revenueHostId: "host_1" }];
  const at = new Date("2026-11-28T00:00:00Z");
  advances = [
    { id: "a1", zoomHostId: "host_1", amountMinor: 30000, currency: "GBP", reason: "Advance given at the start of the course", occurredOn: at, createdBy: "admin@example.test", createdAt: at },
    { id: "x", zoomHostId: "someone_else", amountMinor: 99999, currency: "GBP", reason: "Another teacher's advance", occurredOn: at, createdBy: "admin@example.test", createdAt: at },
  ];
  ownShare = { percent: 70, shareGbp: 56000, advanceAppliedGbp: 30000, advanceRemainingGbp: 0, payableGbp: 26000, toDate: { earnedGbp: 56000, advanceGivenGbp: 30000, advanceRecoveredGbp: 30000, advanceRemainingGbp: 0 } };
  const text = walk(await page({ period: "2026-11" })).text.join(" ");
  const order = ["Payable for", "£260.00", "share (", "£560.00", "− Advance recovered", "− £300.00", "= Payable", "£260.00", "Total earned to date"];
  let from = 0;
  for (const piece of order) { const at = text.indexOf(piece, from); assert.ok(at >= from, piece); from = at + piece.length; }
  assert.ok(text.includes("Advance given at the start of the course"));
  assert.ok(text.includes("28 Nov 2026"));
  assert.ok(text.includes("£300.00"));
  assert.ok(!text.includes("Another teacher"));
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
