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
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => ({ role, readOnly: role !== "SUPER_ADMIN", fullStudentAccess: role === "SUPER_ADMIN" }) } });
mock.module(file("../services/sirah-group.service.ts"), { namedExports: { sirahOverviewCounts: async () => ({ total: 11, paid: 2, pending: 1, needsReview: 1, groupAdded: 1, groupNotAdded: 1, excluded: 0, archived: 0, active: 5, activePaying: 2, paidThisMonth: 1, pendingThisMonth: 1, pendingGraceThisMonth: 0, scholarships: 3, withAccess: 6, accessPaid: 1, accessScholarships: 3, accessPayLater: 2, accessDue: 0, owesNoAccess: 3, owesNoAccessSplit: { manual: 3, stripe: 0 }, toCheck: 0, left: 2, leftBreakdown: { LEFT_BY_CHOICE: 0, REMOVED_BY_TGA: 0, NO_RESPONSE: 0, OTHER: 0, NOT_MARKED: 2 }, toChase: 1, toChaseSplit: { manual: 0, stripe: 1 }, receiptsToApprove: 1 }) } });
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
// The roster behind the mocked split: 2 paid (PKR 7,000 gross) and 1 pending (PKR 3,500 outstanding).
const rosterStudent = (id: string, name: string, status: "Paid" | "Pending" | "Scholarship", amountMinor: number | null, currency = "PKR") => ({
  id, reference: `SIRAH-${id}`, name, email: `${id}@example.test`, phone: "", country: "Pakistan", plan: "MONTHLY",
  currency, feeMinor: 350000, status, amountMinor, method: "JazzCash",
});
const rosterStudents = [
  rosterStudent("o1", "Amina", "Paid", 350000),
  rosterStudent("o2", "Bilal", "Paid", 350000),
  rosterStudent("o3", "Chen", "Pending", 350000),
];
const flat = (html: string) => html.replace(/<!-- -->/g, "");
mock.module(file("../services/sirah-partners.service.ts"), { namedExports: {
  sirahPartnerReports: async () => [partnerReport],
  sirahPartnerCodes: async () => ["muslim-identity"],
  sirahPartnerReport: async () => ({ ...partnerReport, students: rosterStudents }),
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
    // The revenue card (Super Admin only) and the month cards name the same billing month.
    assert.equal(html.includes("December revenue"), current === "SUPER_ADMIN");
    assert.match(html, /owe a fee, follow up/);
    assert.match(html, />Scholarship</);
    assert.match(html, /free place/);
    assert.match(html, />Pending</);
    assert.match(html, /December paid/);
    assert.match(html, /add up to the total: 6 \+ 3 \+ 2 = 11\./);
    assert.match(html, /add up to Active: 1 \+ 3 \+ 2 = 6\./);
    // TGA only: no referral-partner rows, no partner filter, no partner split.
    assert.ok(!html.includes('id="sirah-partners-title"'));
    assert.doesNotMatch(html, /Muslim Identity/);
    assert.doesNotMatch(html, /partner=/);
    assert.doesNotMatch(html, /Filter revenue by referral source/);
    assert.doesNotMatch(html, /Partner share|TGA net revenue/);
    // Only the Super Admin gets a pointer to the Partners page.
    assert.equal(html.includes('href="/admin/sirah/partners"'), current === "SUPER_ADMIN");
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
    const html = renderToStaticMarkup(<SirahAdminShell access={{ role: current, roleLabel: current, canCreateDiscountCodes: canManage, canManageEnrolments: canManage, canManageAccess: current === "SUPER_ADMIN", canAssignReviewers: current === "SUPER_ADMIN", canViewActivity: current === "SUPER_ADMIN", canEditCourseSettings: canManage }} signedInAs="test">content</SirahAdminShell>);
    assert.equal(html.includes(">Students<"), canManage);
    assert.equal(html.includes("Payments and reviews"), canManage);
    assert.equal(html.includes('href="/admin"') && html.includes("All courses"), current === "SUPER_ADMIN");
    assert.equal(html.includes("Activity log"), current === "SUPER_ADMIN");
    assert.ok(html.includes("Live sessions"));
    assert.ok(html.includes("Resources and notices"));
    assert.equal(html.includes("Course settings"), canManage);
    assert.equal(html.includes('href="/admin/sirah/partners"'), current === "SUPER_ADMIN");
    assert.equal(html.includes('href="/admin/sirah/my-reviews"'), current !== "SUPER_ADMIN");
    assert.equal(html.includes('href="/admin/sirah/reviewers"'), current === "SUPER_ADMIN");
  }
  // A Review Lead assigns students and is never assigned any: Reviewers replaces the own queue.
  const lead = renderToStaticMarkup(<SirahAdminShell access={{ role: "MANAGER", roleLabel: "Review Lead", canCreateDiscountCodes: true, canManageEnrolments: true, canManageAccess: false, canAssignReviewers: true, canViewActivity: false, canEditCourseSettings: true }} signedInAs="test">content</SirahAdminShell>);
  for (const page of ["reviewers", "progress", "messages"]) assert.ok(lead.includes(`href="/admin/sirah/${page}"`), page);
  assert.ok(!lead.includes('href="/admin/sirah/my-reviews"'));
  assert.ok(!lead.includes("Activity log"));
});
test("course settings page holds the commencement editor", async () => {
  const { default: Settings } = await import("../app/admin/sirah/(workspace)/settings/page");
  role = "SUPER_ADMIN";
  assert.match(renderToStaticMarkup(await Settings()), /Cohort settings/);
  role = "MANAGER";
  await assert.rejects(Settings(), /redirect:\/admin\/sirah\/overview/);
});
test("Partners page: roster and revenue split, for the Super Admin only", async () => {
  const { default: Partners } = await import("../app/admin/sirah/(workspace)/partners/page");
  {
    role = "SUPER_ADMIN";
    const html = renderToStaticMarkup(await Partners({ searchParams: Promise.resolve({}) }));
    assert.match(html, /Amina/);
    assert.match(html, /December pending/);
    assert.match(html, /Export Muslim Identity students \(CSV\)/);
    assert.ok(html.includes("December revenue split"));
    assert.ok(html.includes("Partner share"));
    assert.ok(html.includes("TGA share"));
    assert.match(html, /PKR\s?2,100\.00/, "the partner's share amount");
    assert.ok(html.includes("TGA 70% / partner 30%"));
    // The roster is a labelled table with one column per field.
    for (const header of ["Name", "Email", "Phone", "Agreed fee", "December status", "Amount", "Method"])
      assert.match(html, new RegExp(`<th scope="col"[^>]*>${header}</th>`));
    assert.match(html, /<span class="badge badgePaid">Paid<\/span>/);
    assert.match(html, /<td>JazzCash<\/td>/);
    // Footer subtotal: it reconciles with the split card
    // (collected = gross PKR 7,000, owed = outstanding PKR 3,500).
    const foot = flat(html.slice(html.indexOf("<tfoot"), html.indexOf("</tfoot>")));
    assert.match(foot, /<tfoot class="totals">/);
    assert.match(foot, /<th scope="row" colSpan="4">Total · 3 students<\/th>/);
    assert.match(foot, /Collected \(2 paid\).*Owed \(1 pending\)/);
    assert.match(foot, /<td class="num"><span class="totalLine">PKR\s?7,000\.00<\/span><span class="totalLine">PKR\s?3,500\.00<\/span><\/td>/);
  }
  // More than one currency: an overall count, then a subtotal per currency.
  const { SirahPartnerRoster } = await import("../components/sirah/admin-partners");
  const mixed = flat(renderToStaticMarkup(
    <SirahPartnerRoster
      code="muslim-identity"
      report={{ name: "Muslim Identity", monthName: "December", students: [
        ...rosterStudents,
        rosterStudent("g1", "Dawud", "Paid", 2999, "GBP"),
        rosterStudent("g2", "Esa", "Scholarship", null, "GBP"),
      ] }}
    />,
  ));
  const mixedFoot = mixed.slice(mixed.indexOf("<tfoot"));
  assert.match(mixedFoot, /colSpan="7">Total · 5 students</);
  assert.match(mixedFoot, /Total PKR · 3 students.*PKR\s?7,000\.00.*PKR\s?3,500\.00/);
  assert.match(mixedFoot, /Total GBP · 2 students.*Collected \(1 paid\).*Owed \(0 pending\).*GBP\s?29\.99.*GBP\s?0\.00/);
  for (const current of ["MANAGER", "COMMUNITY_LEAD"] as const) {
    role = current;
    await assert.rejects(Partners({ searchParams: Promise.resolve({}) }), /redirect:\/admin\/sirah\/overview/);
  }
});
test("the convert section offers only what the record allows, and says when a card is cancelled", async () => {
  const { ConvertStudentForm } = await import("../components/sirah/admin-convert");
  const { SCHOLARSHIP_ORDER_VERSION } = await import("../lib/sirah/scholarship-application");
  const paying = { pricingVersion: "v", amountMinor: 300000, currency: "PKR", paidCount: 1, method: "STRIPE" as string | null, nextBillingAt: null, hasDiscount: false, hasSubscription: true, hasMonthlyPlan: false, enrolmentState: "ACTIVE", cancelledAt: null };
  const html = (order: typeof paying) => renderToStaticMarkup(React.createElement(ConvertStudentForm, { order, busy: false, disabled: false, onConvert: () => {} }));
  assert.match(html(paying), /card subscription is cancelled now/);
  assert.match(html(paying), /Convert to full scholarship/);
  assert.doesNotMatch(html(paying), /Move to paying/);
  const free = { ...paying, pricingVersion: SCHOLARSHIP_ORDER_VERSION, amountMinor: 0, method: null, hasSubscription: false };
  assert.match(html(free), /Move to paying/);
  assert.doesNotMatch(html(free), /name="plan"|Convert to full/); // paid monthly before, so monthly again
  assert.match(html({ ...free, paidCount: 0 }), /name="plan"/);
  assert.equal(html({ ...free, enrolmentState: "COMPLETED" }), "");
});
test("the leaving form offers the guess only as the empty option; the summary shows type and reason", async () => {
  const { LeftReasonForm, LeftSummary } = await import("../components/sirah/admin-left-reason");
  const failed = { leftType: null as string | null, leftReason: null as string | null, method: "STRIPE", paymentState: "FAILED" };
  const form = (o: typeof failed) => renderToStaticMarkup(React.createElement(LeftReasonForm, { order: o, busy: false, disabled: false, onSave: () => {} }));
  assert.match(form(failed), /<option value="" selected="">Card failed \(not confirmed\)<\/option>/);
  assert.match(form(failed), /<textarea[^>]* required=""/);
  const chosen = form({ ...failed, leftType: "LEFT_BY_CHOICE" });
  assert.match(chosen, /<option value="LEFT_BY_CHOICE" selected="">Left by choice</);
  assert.doesNotMatch(chosen, /<textarea[^>]* required=""/);
  const noResponse = form({ ...failed, leftType: "NO_RESPONSE" });
  assert.match(noResponse, /<option value="NO_RESPONSE" selected="">Removed: no response after follow-ups</);
  assert.doesNotMatch(noResponse, /<textarea[^>]* required=""/);
  const summary = (o: typeof failed) => renderToStaticMarkup(React.createElement(LeftSummary, { order: { enrolmentState: "CANCELLED", ...o }, now: new Date() }));
  assert.equal(summary(failed), "<p>Card failed (not confirmed)</p>");
  const badge = '<p><span class="ga-admin-status is-neutral">Left</span></p>';
  assert.equal(summary({ ...failed, leftType: "REMOVED_BY_TGA", leftReason: "Repeated absence" }), `${badge}<p>Removed by TGA</p><p>Repeated absence</p>`);
  assert.equal(summary({ ...failed, leftType: "NO_RESPONSE" }), `${badge}<p>Removed: no response after follow-ups</p>`);
  assert.equal(summary({ ...failed, leftReason: "Moved abroad" }), `${badge}<p>Other</p><p>Moved abroad</p>`);
  assert.equal(summary({ ...failed, paymentState: "PAID" }), `${badge}<p>Reason not set</p>`);
  // Payments stopped, access still open: nothing to show.
  assert.equal(summary({ ...failed, paymentState: "PAID", enrolmentState: "ACTIVE", cancelledAt: new Date() } as typeof failed), "");
  // Still continuing: selected in the form (so it can be changed back), and shown under the status.
  const continuing = form({ ...failed, leftType: "STILL_CONTINUING" });
  assert.match(continuing, /<option value="STILL_CONTINUING" selected="">Still continuing \(card failed\)</);
  assert.match(continuing, /<option value="CARD_FAILED">Card failed</);
  assert.match(continuing, /Note \(optional\)/);
  assert.equal(summary({ ...failed, leftType: "STILL_CONTINUING" }), "<p>Still continuing (card failed)</p>");
});
