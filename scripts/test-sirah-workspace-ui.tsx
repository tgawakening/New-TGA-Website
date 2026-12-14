import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { billingMonthWindow, DEFAULT_SIRAH_CYCLE } from "../lib/sirah/billing-cycle";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
type Role = "SUPER_ADMIN" | "MANAGER" | "COMMUNITY_LEAD";
let role: Role = "SUPER_ADMIN";
mock.module("server-only", { namedExports: {} });
mock.module("next/navigation", { namedExports: { usePathname: () => "/admin/sirah/overview", redirect: (url: string) => { throw Error(`redirect:${url}`); } } });
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => ({ role, readOnly: role !== "SUPER_ADMIN" }) } });
mock.module(file("../services/sirah-group.service.ts"), { namedExports: { sirahOverviewCounts: async () => ({ total: 4, paid: 2, pending: 1, needsReview: 1, groupAdded: 1, groupNotAdded: 1, excluded: 0, archived: 0, active: 5, activePaying: 2, paidThisMonth: 1, pendingThisMonth: 1, scholarships: 3 }) } });
mock.module(file("../components/sirah/admin-cohort.tsx"), { namedExports: { SirahAdminCohort: () => React.createElement("span", null, "Cohort settings") } });
const window = billingMonthWindow(new Date("2026-12-10T07:00:00Z"), DEFAULT_SIRAH_CYCLE);
mock.module(file("../services/sirah-cohort.service.ts"), { namedExports: { currentSirahBillingMonth: async () => window } });
mock.module(file("../services/sirah-fee-month.service.ts"), { namedExports: { sirahFeeMonthTotals: async () => ({ monthName: window.monthName, currencies: [] }) } });
const partnerReport = {
  code: "muslim-identity", name: "Muslim Identity", tgaSharePercent: 70, monthName: window.monthName, start: window.start, end: window.end,
  students: [], totals: { students: 3, active: 3, paid: 2, pending: 1, scholarships: 0 },
  revenue: [{ currency: "PKR", paidStudents: 2, collectedMinor: 700000, refundedMinor: 0, pendingStudents: 1, outstandingMinor: 350000, methods: [], tgaNetMinor: 490000,
    sources: [{ partnerCode: "muslim-identity", paidStudents: 2, grossMinor: 700000, tgaShareMinor: 490000, partnerShareMinor: 210000 }] }],
};
mock.module(file("../services/sirah-partners.service.ts"), { namedExports: {
  sirahPartnerReports: async () => [partnerReport],
  sirahPartnerCodes: async () => ["muslim-identity"],
  sirahPartnerReport: async () => ({ ...partnerReport, students: [{ id: "o1", reference: "SIRAH-1", name: "Amina", email: "amina@example.test", phone: "", country: "Pakistan", plan: "MONTHLY", currency: "PKR", feeMinor: 350000, status: "Paid", amountMinor: 350000, method: "JazzCash" }] }),
} });
mock.module(file("../components/sirah/admin-payment-totals.tsx"), { namedExports: { SirahPaymentsReceived: () => React.createElement("span", null, "All-time totals") } });
mock.module(file("../components/admin/admin-logout-button.tsx"), { defaultExport: () => null });
mock.module(file("../components/sirah/admin-app.tsx"), { namedExports: { SirahAppInstallButton: () => null } });
mock.module(file("../components/brand-logo.tsx"), { namedExports: { BrandLogo: () => null } });

test("overview keeps counts visible and renders totals only to the Super Admin", async () => {
  const { default: Overview } = await import("../app/admin/sirah/(workspace)/overview/page");
  for (const current of ["SUPER_ADMIN", "MANAGER", "COMMUNITY_LEAD"] as const) {
    role = current;
    const html = renderToStaticMarkup(await Overview());
    assert.match(html, /Total registered/);
    // The revenue card (Super Admin only) and the pending card name the same billing month.
    assert.equal(html.includes("December revenue"), current === "SUPER_ADMIN");
    assert.match(html, /December pending/);
    assert.match(html, /Scholarships/);
    assert.match(html, /On full scholarship/);
    // The funnel: Active students = December paid + December pending + scholarships.
    assert.match(html, /Active students/);
    assert.match(html, /December paid/);
    assert.match(html, /Active students = December paid \+ December pending \+ scholarships\./);
    // TGA only: no referral-partner rows, no partner filter, no partner split.
    assert.ok(!html.includes('id="sirah-partners-title"'));
    assert.doesNotMatch(html, /Muslim Identity/);
    assert.doesNotMatch(html, /partner=/);
    assert.doesNotMatch(html, /Filter revenue by referral source/);
    assert.doesNotMatch(html, /Partner share|TGA net revenue/);
    // Managers and the Super Admin get a pointer to the Partners page.
    assert.equal(html.includes('href="/admin/sirah/partners"'), current !== "COMMUNITY_LEAD");
    assert.doesNotMatch(html, />Paid December</);
    assert.doesNotMatch(html, />Paid</);
    assert.doesNotMatch(html, /Verified payment received/);
    assert.doesNotMatch(html, /Registered, payment not yet complete/);
    if (current === "SUPER_ADMIN") assert.match(html, /7 December to 6 January/);
    // Overview is a current-month snapshot: no all-time breakdown, no cohort editor.
    assert.ok(!html.includes("All-time totals"));
    assert.ok(!html.includes("Cohort settings"));
    if (current === "COMMUNITY_LEAD") assert.doesNotMatch(html, /href="\/admin\/sirah(?:\?|")/);
  }
});
test("revenue card shows TGA's own collected, outstanding and methods, with no partner filter or split", async () => {
  const { SirahFeeMonthCard } = await import("../components/sirah/admin-fee-month");
  const html = renderToStaticMarkup(
    <SirahFeeMonthCard
      monthName="December"
      rangeLabel="7 December to 6 January"
      currencies={[{
        currency: "PKR", paidStudents: 2, collectedMinor: 700000, refundedMinor: 0, pendingStudents: 1, outstandingMinor: 350000,
        methods: [{ method: "JAZZCASH", paidStudents: 2, collectedMinor: 700000, refundedMinor: 0, pendingStudents: 1, outstandingMinor: 350000 }],
        sources: [{ partnerCode: null, paidStudents: 2, grossMinor: 700000, tgaShareMinor: 700000, partnerShareMinor: 0 }],
        tgaNetMinor: 700000,
      }]}
    />,
  );
  assert.match(html, /December revenue/);
  assert.match(html, /Collected from 2 students/);
  assert.match(html, /Outstanding:/);
  assert.match(html, /JazzCash/);
  assert.match(html, /CSV covers TGA&#x27;s own students only/);
  assert.doesNotMatch(html, /Filter revenue by referral source/);
  assert.doesNotMatch(html, /overview\?partner=/);
  assert.doesNotMatch(html, /TGA net revenue|Partner share|after partner/);
});
test("workspace navigation follows role access", async () => {
  const { SirahAdminShell } = await import("../components/sirah/admin-shell");
  for (const current of ["SUPER_ADMIN", "MANAGER", "COMMUNITY_LEAD"] as const) {
    const canManage = current !== "COMMUNITY_LEAD";
    const html = renderToStaticMarkup(<SirahAdminShell access={{ role: current, roleLabel: current, canCreateDiscountCodes: canManage, canManageEnrolments: canManage, canManageAccess: current === "SUPER_ADMIN", canViewActivity: current === "SUPER_ADMIN", canEditCourseSettings: canManage }} signedInAs="test">content</SirahAdminShell>);
    assert.equal(html.includes(">Students<"), canManage);
    assert.equal(html.includes("Payments and reviews"), canManage);
    assert.equal(html.includes("Main dashboard"), current === "SUPER_ADMIN");
    assert.equal(html.includes("Activity log"), current === "SUPER_ADMIN");
    assert.ok(html.includes("Live sessions"));
    assert.ok(html.includes("Resources and notices"));
    assert.equal(html.includes("Course settings"), canManage);
    assert.equal(html.includes('href="/admin/sirah/partners"'), canManage);
  }
});
test("course settings page holds the commencement editor", async () => {
  const { default: Settings } = await import("../app/admin/sirah/(workspace)/settings/page");
  role = "SUPER_ADMIN";
  assert.match(renderToStaticMarkup(await Settings()), /Cohort settings/);
  role = "MANAGER";
  await assert.rejects(Settings(), /redirect:\/admin\/sirah\/overview/);
});
test("Partners page: roster and counts for Managers, revenue split for the Super Admin only", async () => {
  const { default: Partners } = await import("../app/admin/sirah/(workspace)/partners/page");
  for (const current of ["SUPER_ADMIN", "MANAGER"] as const) {
    role = current;
    const html = renderToStaticMarkup(await Partners({ searchParams: Promise.resolve({}) }));
    const owner = current === "SUPER_ADMIN";
    assert.match(html, /Amina/);
    assert.match(html, /December pending/);
    assert.match(html, /Export Muslim Identity students \(CSV\)/);
    assert.equal(html.includes("December revenue split"), owner);
    assert.equal(html.includes("Partner share"), owner);
    assert.equal(html.includes("TGA share"), owner);
    assert.equal(/PKR\s?2,100\.00/.test(html), owner, "the partner's share amount");
    assert.equal(html.includes("TGA 70% / partner 30%"), owner);
    // The roster is a labelled table with one column per field.
    for (const header of ["Name", "Email", "Phone", "Agreed fee", "December status", "Amount", "Method"])
      assert.match(html, new RegExp(`<th scope="col"[^>]*>${header}</th>`));
    assert.match(html, /<span class="badge badgePaid">Paid<\/span>/);
    assert.match(html, /<td>JazzCash<\/td>/);
  }
  role = "COMMUNITY_LEAD";
  await assert.rejects(Partners({ searchParams: Promise.resolve({}) }), /redirect:\/admin\/sirah\/overview/);
});
