/**
 * Sīrah admin roles, group-added tracking and access management, exercised
 * through the real route handlers and services against an in-memory Prisma
 * stand-in (no database, no network).
 */
import assert from "node:assert/strict";
import test, { before, beforeEach, mock } from "node:test";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { installFakePrisma, table, tables, defaults, type Row } from "./fixtures/fake-prisma";

const base = "https://tga.example";
const SUPER_EMAIL = "owner@tga.example";
const SUPER_TOKEN = "isolated-super-admin-token";
for (const key of Object.keys(process.env))
  if (key.startsWith("SIRAH_") || key.startsWith("ADMIN_") || key === "RESEND_API_KEY")
    delete process.env[key];
Object.assign(process.env, {
  NEXT_PUBLIC_APP_URL: base,
  ADMIN_DASHBOARD_EMAIL: SUPER_EMAIL,
  ADMIN_DASHBOARD_PASSWORD: "owner-test-password",
  ADMIN_DASHBOARD_SECRET: "isolated-admin-test-secret",
  ADMIN_API_TOKEN: SUPER_TOKEN,
});
installFakePrisma();

/* A simulated page request for routes that read the signed-in user from
 * next/headers (cookies()) rather than from the Request they are given, such
 * as the agreement download via taskAdminRole(). Inside asPageRequest(),
 * cookies() and headers() read that request; outside it they throw exactly as
 * Next does when called outside a request scope, so every other call in this
 * suite behaves as before. Test code only: no route or app code changes. */
const pageRequest = new AsyncLocalStorage<Request>();
function currentRequest() {
  const request = pageRequest.getStore();
  if (!request) throw new Error("`cookies` was called outside a request scope.");
  return request;
}
function requestCookies() {
  const pairs = (currentRequest().headers.get("cookie") ?? "").split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf("=");
    return { name: part.slice(0, at), value: decodeURIComponent(part.slice(at + 1)) };
  });
  return {
    get: (name: string) => pairs.find((c) => c.name === name),
    getAll: (name?: string) => (name ? pairs.filter((c) => c.name === name) : pairs),
    has: (name: string) => pairs.some((c) => c.name === name),
    toString: () => pairs.map((c) => `${c.name}=${c.value}`).join("; "),
  };
}
mock.module("next/headers", {
  namedExports: {
    cookies: async () => requestCookies(),
    headers: async () => currentRequest().headers,
    draftMode: async () => ({ isEnabled: false, enable() {}, disable() {} }),
  },
});
/** Call a route handler as Next would for a page request: next/headers sees `request`. */
const asPageRequest = (handler: Handler, request: Request) => pageRequest.run(request, () => handler(request));

type Handler = (request: Request) => Promise<Response>;
let createSession: typeof import("../lib/auth/session").createSession;
let getSirahWorkspaceAccess: typeof import("../lib/auth/sirah-workspace").getSirahWorkspaceAccess;
let groupStatus: Handler;
let leftReasonPost: Handler;
let enrolmentsGet: Handler;
let enrolmentsPost: Handler;
let totalsGet: Handler;
let ledgerGet: Handler;
let agreementGet: Handler;
let discountPost: Handler;
let customLinkPost: Handler;
let scholarshipPost: Handler;
let accessGet: Handler;
let accessPost: Handler;
let listSirahAdmin: typeof import("../services/sirah-admin.service").listSirahAdmin;
let sirahCsv: typeof import("../services/sirah-admin.service").sirahCsv;
let sirahOverviewCounts: typeof import("../services/sirah-group.service").sirahOverviewCounts;
let guard: typeof import("../lib/sirah/team-guard");
let SIRAH_SLUG = "";

before(async () => {
  ({ createSession } = await import("../lib/auth/session"));
  ({ getSirahWorkspaceAccess } = await import("../lib/auth/sirah-workspace"));
  ({ POST: groupStatus } = await import("../app/api/admin/sirah/group-status/route"));
  ({ POST: leftReasonPost } = await import("../app/api/admin/sirah/left-reason/route"));
  ({ GET: enrolmentsGet, POST: enrolmentsPost } = await import("../app/api/admin/sirah/route"));
  ({ GET: totalsGet } = await import("../app/api/admin/sirah/totals/route"));
  ({ GET: ledgerGet } = await import("../app/api/admin/sirah/ledger/route"));
  ({ GET: agreementGet } = await import("../app/api/admin/sirah/agreement/route"));
  ({ POST: discountPost } = await import("../app/api/admin/sirah/discount/route"));
  ({ POST: customLinkPost } = await import("../app/api/admin/sirah/custom-link/route"));
  ({ POST: scholarshipPost } = await import("../app/api/admin/sirah/scholarships/route"));
  ({ GET: accessGet, POST: accessPost } = await import("../app/api/admin/sirah/access/route"));
  ({ listSirahAdmin, sirahCsv } = await import("../services/sirah-admin.service"));
  ({ sirahOverviewCounts } = await import("../services/sirah-group.service"));
  guard = await import("../lib/sirah/team-guard");
  ({ SIRAH_SLUG } = await import("../lib/sirah/catalog"));
});

let courseId = "";
beforeEach(() => {
  tables.clear();
  courseId = randomUUID();
  table("course").push({ id: courseId, slug: SIRAH_SLUG });
});

function user(role: string, email = `${role.toLowerCase()}-${randomUUID()}@example.test`, status = "ACTIVE") {
  const row: Row = { id: randomUUID(), email, fullName: `${role} person`, role, status, passwordHash: "x", phoneCountryCode: "", phoneNumber: "", createdAt: new Date(), updatedAt: new Date() };
  table("user").push(row);
  return row as Row & { id: string; email: string };
}
function order(overrides: Row = {}) {
  const owner = user("STUDENT");
  const row: Row = {
    ...defaults.sirahOrder,
    id: randomUUID(), userId: owner.id, courseId, batchCode: "beyond-chronology-2026",
    reference: `SIRAH-${randomUUID().toUpperCase()}`, phoneE164: "", countryCode: "GB", countryName: "United Kingdom",
    marketCode: "GB", plan: "ANNUAL", method: "STRIPE", currency: "GBP", amountMinor: 32389, totalMinor: 32389,
    pricingVersion: "v", paymentState: "PAID", enrolmentState: "ACTIVE", paidCount: 1, paidMinor: 32389, revision: 4,
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  table("sirahOrder").push(row);
  return row as Row & { id: string };
}
type As = { session?: string; superAdmin?: boolean; origin?: string };
function req(path: string, as: As, body?: unknown) {
  const headers: Record<string, string> = { origin: as.origin ?? base, "content-type": "application/json" };
  if (as.session) headers.cookie = `ga_session=${as.session}`;
  if (as.superAdmin) headers["x-admin-token"] = SUPER_TOKEN;
  return new Request(base + path, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const sessionFor = async (role: string) => {
  const u = user(role);
  return { user: u, session: await createSession(u.id, 12) };
};
const sirahOrderRow = (id: string) => table("sirahOrder").find((r) => r.id === id)!;

test("workspace roles map onto the existing access flags (no new auth)", async () => {
  // The permission flags are compared exactly as before; the acting identity
  // (actor, superAdmin, canManageAdmins) is checked on its own.
  const flags = (access: Awaited<ReturnType<typeof getSirahWorkspaceAccess>>) => {
    if (!access) return access;
    const { actor, superAdmin, canManageAdmins, ...rest } = access;
    void actor; void superAdmin; void canManageAdmins;
    return rest;
  };
  const sup = await getSirahWorkspaceAccess(req("/", { superAdmin: true }));
  assert.deepEqual(flags(sup), { role: "SUPER_ADMIN", readOnly: false, canApproveScholarships: true, canCreateDiscountCodes: true, canManageEnrolments: true, canManageAccess: true, canMarkGroupAdded: true, fullStudentAccess: true, canSendPaymentLink: true, canAssignReviewers: true });
  assert.equal(sup?.actor.role, "SUPER_ADMIN");
  assert.equal(sup?.superAdmin, true);
  assert.equal(sup?.canManageAdmins, true);
  const manager = await sessionFor("SIRAH_REVIEWER");
  const managerAccess = await getSirahWorkspaceAccess(req("/", manager));
  assert.deepEqual(flags(managerAccess), { role: "MANAGER", readOnly: true, canApproveScholarships: true, canCreateDiscountCodes: true, canManageEnrolments: true, canManageAccess: false, canMarkGroupAdded: false, fullStudentAccess: false, canSendPaymentLink: true, canAssignReviewers: false });
  assert.deepEqual([managerAccess?.actor.role, managerAccess?.actor.label, managerAccess?.superAdmin], ["MANAGER", `reviewer:${manager.user.email}`, false]);
  const lead = await sessionFor("SIRAH_VIEWER");
  const leadAccess = await getSirahWorkspaceAccess(req("/", lead));
  assert.deepEqual(flags(leadAccess), { role: "COMMUNITY_LEAD", readOnly: true, canApproveScholarships: false, canCreateDiscountCodes: false, canManageEnrolments: false, canManageAccess: false, canMarkGroupAdded: false, fullStudentAccess: false, canSendPaymentLink: false, canAssignReviewers: false });
  assert.equal(leadAccess?.actor.role, "COMMUNITY_LEAD");
  const student = await sessionFor("STUDENT");
  assert.equal(await getSirahWorkspaceAccess(req("/", student)), null);
  assert.equal(await getSirahWorkspaceAccess(req("/", {})), null);
});

test("the Super Admin can mark added-to-group, and that write touches nothing else", async () => {
  const admin = { superAdmin: true };
  const o = order();
  const before = { ...o };
  const added = await groupStatus(req("/api/admin/sirah/group-status", admin, { orderId: o.id, added: true }));
  assert.equal(added.status, 200);
  assert.equal((await added.json()).changed, true);
  const row = sirahOrderRow(o.id);
  assert.ok(row.groupAddedAt instanceof Date);
  assert.ok(row.groupAddedBy);
  for (const key of ["revision", "paymentState", "enrolmentState", "paidMinor", "paidCount", "amountMinor", "invitationState", "method"])
    assert.equal(row[key], before[key], `${key} unchanged`);
  // Idempotent: a second "added" is a no-op with no second audit.
  const again = await groupStatus(req("/api/admin/sirah/group-status", admin, { orderId: o.id, added: true }));
  assert.equal((await again.json()).changed, false);
  assert.equal(table("sirahAudit").filter((a) => a.action === "GROUP_ADDED").length, 1);
  assert.equal(table("sirahAudit")[0].actor, row.groupAddedBy);
  // Undo clears both fields and is audited.
  const removed = await groupStatus(req("/api/admin/sirah/group-status", admin, { orderId: o.id, added: false }));
  assert.equal(removed.status, 200);
  assert.equal(sirahOrderRow(o.id).groupAddedAt, null);
  assert.equal(sirahOrderRow(o.id).groupAddedBy, null);
  assert.ok(table("sirahAudit").some((a) => a.action === "GROUP_REMOVED"));
  assert.equal(sirahOrderRow(o.id).revision, before.revision);
});

test("the group toggle is strict and refuses Managers, Community Leads, students, anonymous callers and other origins", async () => {
  const o = order();
  const smuggled = await groupStatus(req("/api/admin/sirah/group-status", { superAdmin: true }, { orderId: o.id, added: true, paymentState: "REFUNDED" }));
  assert.equal(smuggled.status, 400);
  const lead = await sessionFor("SIRAH_VIEWER");
  const manager = await sessionFor("SIRAH_REVIEWER");
  const student = await sessionFor("STUDENT");
  for (const actor of [lead, manager, student, {}])
    for (const added of [true, false])
      assert.equal((await groupStatus(req("/api/admin/sirah/group-status", actor, { orderId: o.id, added }))).status, 401);
  assert.equal((await groupStatus(req("/api/admin/sirah/group-status", { superAdmin: true, origin: "https://evil.example" }, { orderId: o.id, added: true }))).status, 403);
  assert.equal(sirahOrderRow(o.id).groupAddedAt, null);
  assert.equal(sirahOrderRow(o.id).paymentState, "PAID");
});

test("a Community Lead cannot read or export student records", async () => {
  const lead = await sessionFor("SIRAH_VIEWER");
  const o = order({ paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", method: "BANK_TRANSFER", paidCount: 0, paidMinor: 0 });
  const snapshot = JSON.stringify(sirahOrderRow(o.id));
  assert.equal((await enrolmentsPost(req("/api/admin/sirah", lead, { orderId: o.id, revision: 4, action: "APPROVE", verifiedTransfer: true }))).status, 401);
  assert.equal((await discountPost(req("/api/admin/sirah/discount", lead, { amountMinor: 100000 }))).status, 401);
  assert.equal((await customLinkPost(req("/api/admin/sirah/custom-link", lead, { fullName: "Lead attempt", email: "lead-attempt@example.test", plan: "ANNUAL", countryCode: "GB", amount: "1" }))).status, 401);
  assert.equal((await scholarshipPost(req("/api/admin/sirah/scholarships", lead, { applicationId: "x", approve: true }))).status, 403);
  assert.equal((await accessGet(req("/api/admin/sirah/access", lead))).status, 401);
  assert.equal((await accessPost(req("/api/admin/sirah/access", lead, { action: "REVOKE", userId: lead.user.id }))).status, 401);
  assert.equal(JSON.stringify(sirahOrderRow(o.id)), snapshot, "no order field changed");
  assert.equal(table("sirahManualDiscount").length, 0);
  assert.equal((await enrolmentsGet(req("/api/admin/sirah", lead))).status, 403);
  assert.equal((await enrolmentsGet(req("/api/admin/sirah?format=csv", lead))).status, 403);
  assert.equal((await ledgerGet(req(`/api/admin/sirah/ledger?id=${o.id}`, lead))).status, 403);
  const agreement = await asPageRequest(agreementGet, req(`/api/admin/sirah/agreement?id=${o.id}`, lead));
  assert.equal(agreement.status, 403);
  assert.equal((await agreement.json()).error, "Admin access is required.", "refused by the route's own role check, after the user lookup resolved");
});

test("only the Super Admin can retrieve totals, including the CSV", async () => {
  const manager = await sessionFor("SIRAH_REVIEWER");
  const lead = await sessionFor("SIRAH_VIEWER");
  for (const actor of [manager, lead]) {
    assert.equal((await totalsGet(req("/api/admin/sirah/totals", actor))).status, 403);
    assert.equal((await totalsGet(req("/api/admin/sirah/totals?format=csv", actor))).status, 403);
  }
  assert.equal((await totalsGet(req("/api/admin/sirah/totals", { superAdmin: true }))).status, 200);
  assert.equal((await totalsGet(req("/api/admin/sirah/totals?format=csv", { superAdmin: true }))).status, 200);
  assert.equal((await enrolmentsGet(req("/api/admin/sirah", manager))).status, 200);
  assert.equal((await enrolmentsGet(req("/api/admin/sirah?format=csv", manager))).status, 200);
});

test("a Manager cannot run enrolment actions or read the ledger; the Super Admin can approve", async () => {
  const manager = await sessionFor("SIRAH_REVIEWER");
  const o = order({ paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", method: "BANK_TRANSFER", paidCount: 0, paidMinor: 0 });
  const snapshot = JSON.stringify(sirahOrderRow(o.id));
  for (const body of [
    { orderId: o.id, revision: 4, action: "APPROVE", verifiedTransfer: true },
    { orderId: o.id, revision: 4, action: "CANCEL", note: "manager attempt" },
    { orderId: o.id, revision: 4, action: "REFUND", note: "manager attempt" },
  ]) {
    const refused = await enrolmentsPost(req("/api/admin/sirah", manager, body));
    assert.equal(refused.status, 403, body.action);
  }
  assert.equal(JSON.stringify(sirahOrderRow(o.id)), snapshot, "no order field changed");
  assert.equal((await ledgerGet(req(`/api/admin/sirah/ledger?id=${o.id}`, manager))).status, 403);
  const approved = await enrolmentsPost(req("/api/admin/sirah", { superAdmin: true }, { orderId: o.id, revision: 4, action: "APPROVE", verifiedTransfer: true }));
  assert.equal(approved.status, 200, await approved.clone().text());
  assert.equal(sirahOrderRow(o.id).paymentState, "PAID");
  assert.equal(sirahOrderRow(o.id).enrolmentState, "ACTIVE");
});

test("Managers cannot reach Access and roles", async () => {
  const manager = await sessionFor("SIRAH_REVIEWER");
  const other = user("SIRAH_REVIEWER");
  assert.equal((await accessGet(req("/api/admin/sirah/access", manager))).status, 401);
  assert.equal((await accessPost(req("/api/admin/sirah/access", manager, { action: "DEMOTE", userId: other.id }))).status, 401);
  assert.equal(table("user").find((u) => u.id === other.id)!.role, "SIRAH_REVIEWER");
});

test("Super Admin manages access: add, promote, demote and revoke (revoke ends sessions)", async () => {
  const sup = { superAdmin: true };
  const added = await accessPost(req("/api/admin/sirah/access", sup, { action: "ADD_LEAD", email: "New.Lead@Example.test", fullName: "New Lead" }));
  assert.equal(added.status, 200);
  const addedBody = await added.json();
  assert.equal(addedBody.role, "SIRAH_VIEWER");
  assert.ok(addedBody.password.length >= 24);
  const lead = table("user").find((u) => u.email === "new.lead@example.test")!;
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "PROMOTE", userId: lead.id }))).status, 200);
  assert.equal(lead.role, "SIRAH_REVIEWER");
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "DEMOTE", userId: lead.id }))).status, 200);
  assert.equal(lead.role, "SIRAH_VIEWER");
  const token = await createSession(lead.id as string, 12);
  assert.ok(await getSirahWorkspaceAccess(req("/", { session: token })));
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "REVOKE", userId: lead.id }))).status, 200);
  assert.equal(lead.status, "SUSPENDED");
  assert.equal(table("session").filter((s) => s.userId === lead.id).length, 0, "sessions ended");
  assert.equal(await getSirahWorkspaceAccess(req("/", { session: token })), null);
  const list = await (await accessGet(req("/api/admin/sirah/access", sup))).json();
  assert.equal(list.rows.find((r: Row) => r.id === lead.id).status, "SUSPENDED");
  // Demote only applies to Managers; students/admin-role accounts are untouchable here.
  const student = user("STUDENT");
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "REVOKE", userId: student.id }))).status, 409);
  assert.equal(student.status, "ACTIVE");
});

test("every access change writes one audit row (who, whose, from/to, when); refusals write none", async () => {
  const sup = { superAdmin: true };
  const post = (body: unknown) => accessPost(req("/api/admin/sirah/access", sup, body));
  assert.equal((await post({ action: "ADD_LEAD", email: "audit.lead@example.test", fullName: "Audit Lead" })).status, 200);
  const target = table("user").find((u) => u.email === "audit.lead@example.test")!;
  assert.equal((await post({ action: "PROMOTE", userId: target.id })).status, 200);
  assert.equal((await post({ action: "DEMOTE", userId: target.id })).status, 200);
  assert.equal((await post({ action: "REVOKE", userId: target.id })).status, 200);
  assert.equal((await post({ action: "ADD_LEAD", email: "audit.lead@example.test", fullName: "Audit Lead" })).status, 200);
  const log = table("sirahAccessAudit");
  assert.deepEqual(
    log.map((r) => [r.action, r.fromRole, r.toRole, r.fromStatus, r.toStatus]),
    [
      ["ADD_LEAD", null, "SIRAH_VIEWER", null, "ACTIVE"],
      ["PROMOTE", "SIRAH_VIEWER", "SIRAH_REVIEWER", "ACTIVE", "ACTIVE"],
      ["DEMOTE", "SIRAH_REVIEWER", "SIRAH_VIEWER", "ACTIVE", "ACTIVE"],
      ["REVOKE", "SIRAH_VIEWER", "SIRAH_VIEWER", "ACTIVE", "SUSPENDED"],
      ["ADD_LEAD", "SIRAH_VIEWER", "SIRAH_VIEWER", "SUSPENDED", "ACTIVE"],
    ],
  );
  for (const row of log) {
    assert.equal(row.targetUserId, target.id);
    assert.equal(row.targetEmail, "audit.lead@example.test");
    assert.match(String(row.actor), /^admin(-api)?:/, "the Super Admin is recorded as the actor");
    assert.ok(row.createdAt instanceof Date);
  }
  // Refused changes (protected Super Admin, non-team account, wrong role, non-admin caller) are not logged.
  const shadow = user("SIRAH_REVIEWER", SUPER_EMAIL);
  const student = user("STUDENT");
  assert.equal((await post({ action: "REVOKE", userId: shadow.id })).status, 409);
  assert.equal((await post({ action: "DEMOTE", userId: student.id })).status, 409);
  assert.equal((await post({ action: "DEMOTE", userId: target.id })).status, 409);
  const manager = await sessionFor("SIRAH_REVIEWER");
  assert.equal((await accessPost(req("/api/admin/sirah/access", manager, { action: "REVOKE", userId: target.id }))).status, 401);
  assert.equal(table("sirahAccessAudit").length, 5);
  // The Super Admin sees the log, newest first.
  const view = await (await accessGet(req("/api/admin/sirah/access", sup))).json();
  assert.equal(view.changes.length, 5);
  // Operator CLI changes are recorded too, attributed to the script.
  const { provisionSirahViewer } = await import("../services/sirah-team.service");
  await provisionSirahViewer("cli.lead@example.test", "CLI Lead");
  assert.equal(table("sirahAccessAudit").at(-1)!.actor, "operator:cli");
});

test("the env Super Admin can never be demoted, revoked or re-provisioned, by anyone", async () => {
  const sup = { superAdmin: true };
  // Even if a team row exists with the Super Admin's email (any case), it is protected.
  const shadow = user("SIRAH_REVIEWER", "Owner@TGA.example");
  for (const action of ["DEMOTE", "REVOKE"]) {
    const response = await accessPost(req("/api/admin/sirah/access", sup, { action, userId: shadow.id }));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Super Admin account cannot be demoted, revoked/);
  }
  assert.equal(shadow.role, "SIRAH_REVIEWER");
  assert.equal(shadow.status, "ACTIVE");
  const reprovision = await accessPost(req("/api/admin/sirah/access", sup, { action: "ADD_LEAD", email: SUPER_EMAIL.toUpperCase(), fullName: "Impostor" }));
  assert.equal(reprovision.status, 409);
  // Pure guard: quoted/whitespace env values and case differences still match.
  const env = { ADMIN_DASHBOARD_EMAIL: '  "Owner@TGA.example" ' };
  assert.equal(guard.isProtectedSuperAdminEmail("owner@tga.example", env), true);
  assert.match(guard.teamChangeRefusal("REVOKE", { email: "OWNER@tga.example", role: "SIRAH_VIEWER", status: "ACTIVE" }, env)!, /Super Admin/);
  assert.equal(guard.isProtectedSuperAdminEmail("anyone@example.test", {}), false);
});

test("Students list filters not-yet-added and needs-attention; CSV and overview count the group", async () => {
  const added = order({ groupAddedAt: new Date("2026-11-10T10:00:00Z"), groupAddedBy: "lead:a@example.test" });
  const notAdded = order();
  const review = order({ paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", paidCount: 0, paidMinor: 0 });
  order({ paymentState: "UNPAID", enrolmentState: "PENDING", paidCount: 0, paidMinor: 0 });
  const notYet = await listSirahAdmin(new URLSearchParams({ group: "NOT_ADDED", payment: "PAID" }));
  assert.deepEqual(notYet.rows.map((r) => r.id), [notAdded.id]);
  const yes = await listSirahAdmin(new URLSearchParams({ group: "ADDED" }));
  assert.deepEqual(yes.rows.map((r) => r.id), [added.id]);
  const attention = await listSirahAdmin(new URLSearchParams({ payment: "NEEDS_ATTENTION" }));
  assert.deepEqual(attention.rows.map((r) => r.id), [review.id]);
  await assert.rejects(listSirahAdmin(new URLSearchParams({ group: "MAYBE" })), /valid group status/);
  const csv = sirahCsv(yes).split("\r\n");
  assert.match(csv[1], /"Yes","2026-11-10T10:00:00\.000Z","lead:a@example\.test"$/);
  assert.deepEqual(await sirahOverviewCounts(), { total: 4, paid: 2, pending: 2, needsReview: 1, groupAdded: 1, groupNotAdded: 1, excluded: 0, archived: 0, active: 2, activePaying: 2, paidThisMonth: 2, pendingThisMonth: 0, pendingGraceThisMonth: 0, scholarships: 0, withAccess: 2, accessPaid: 2, accessScholarships: 0, accessPayLater: 0, accessDue: 0, owesNoAccess: 2, owesNoAccessSplit: { manual: 0, stripe: 2 }, toCheck: 0, left: 0, leftBreakdown: { LEFT_BY_CHOICE: 0, REMOVED_BY_TGA: 0, NO_RESPONSE: 0, OTHER: 0, NOT_MARKED: 0 }, toChase: 2, toChaseSplit: { manual: 0, stripe: 2 }, receiptsToApprove: 0 });
});

/** Cancelled, access over, and moved back to PENDING by the renewal sweep. */
const sweptAway = (): Row => ({ enrolmentState: "PENDING", cancelledAt: new Date("2026-11-01T00:00:00Z"), accessEndsAt: new Date("2026-12-01T00:00:00Z") });

test("needs attention leaves out left students' failed and processing payments, but keeps their receipts", async () => {
  const keep: string[] = [];
  for (const paymentState of ["AWAITING_REVIEW", "PROCESSING", "FAILED"]) {
    // Not left: enrolled, payments stopped but access running, never cancelled.
    for (const state of [{}, { cancelledAt: new Date() }, { ...sweptAway(), cancelledAt: null }])
      keep.push(order({ partnerCode: null, paymentState, ...state }).id);
    // Ended. A failed Stripe card is money owed, so it stays; so does any receipt.
    for (const state of [{ enrolmentState: "CANCELLED" }, sweptAway(), { ...sweptAway(), accessEndsAt: null }]) {
      const ended = order({ partnerCode: null, paymentState, ...state });
      if (paymentState !== "PROCESSING") keep.push(ended.id);
      // Marked as left by staff: only the receipt stays.
      const left = order({ partnerCode: null, paymentState, ...state, leftType: "LEFT_BY_CHOICE" });
      if (paymentState === "AWAITING_REVIEW") keep.push(left.id);
    }
  }
  const list = await listSirahAdmin(new URLSearchParams({ payment: "NEEDS_ATTENTION" }));
  assert.deepEqual(list.rows.map((r) => r.id).sort(), [...keep].sort());
  assert.equal((await sirahOverviewCounts()).needsReview, list.total);
  // The search box narrows the list; it does not replace the rule.
  assert.equal((await listSirahAdmin(new URLSearchParams({ payment: "NEEDS_ATTENTION", q: "SIRAH-" }))).total, list.total);
  assert.equal((await listSirahAdmin(new URLSearchParams({ payment: "NEEDS_ATTENTION", enrolment: "LEFT" }))).total, 6);
});

test("each leaving reason's list matches the card; a recorded reason always wins and a failed card is Pending", async () => {
  const left = { enrolmentState: "CANCELLED", partnerCode: null };
  const failed = { ...left, paymentState: "FAILED" }; // Stripe
  const expected: Record<string, string[]> = {
    LEFT_BY_CHOICE: [order({ ...left, leftType: "LEFT_BY_CHOICE" }).id, order({ ...failed, leftType: "LEFT_BY_CHOICE" }).id, order({ ...sweptAway(), partnerCode: null, leftType: "LEFT_BY_CHOICE", paymentState: "FAILED" }).id],
    REMOVED_BY_TGA: [order({ ...failed, leftType: "REMOVED_BY_TGA" }).id],
    NO_RESPONSE: [order({ ...left, leftType: "NO_RESPONSE" }).id, order({ ...failed, leftType: "NO_RESPONSE", leftReason: "Messaged three times" }).id],
    // A typed reason with no type counts too, whatever the payment state.
    OTHER: [order({ ...left, leftType: "OTHER" }).id, order({ ...failed, leftReason: "Moved abroad" }).id],
    // Stripe but not failed; failed but not Stripe; failed with no method.
    NOT_MARKED: [order(left).id, order({ ...failed, method: "JAZZCASH" }).id, order({ ...failed, method: null }).id],
  };
  // A failed card is owed money, marked or not, even with a note beside the type.
  const pending = [
    order(failed).id, order({ ...sweptAway(), partnerCode: null, paymentState: "FAILED" }).id,
    order({ ...failed, leftType: "CARD_FAILED", leftReason: "Card expired" }).id, order({ ...failed, leftType: "STILL_CONTINUING" }).id,
  ];
  // A type kept from before a student came back does not list them as left.
  order({ partnerCode: null, leftType: "LEFT_BY_CHOICE" });
  const counts = await sirahOverviewCounts();
  assert.deepEqual(counts.leftBreakdown, Object.fromEntries(Object.entries(expected).map(([type, ids]) => [type, ids.length])));
  assert.deepEqual([counts.withAccess, counts.owesNoAccess, counts.left], [1, pending.length, Object.values(expected).flat().length]);
  for (const [enrolment, ids] of [["LEFT", Object.values(expected).flat()], ["OWES_NO_ACCESS", pending], ["REASON_TO_SET", expected.NOT_MARKED]] as const)
    assert.deepEqual((await listSirahAdmin(new URLSearchParams({ enrolment }))).rows.map((r) => r.id).sort(), [...ids].sort(), enrolment);
  for (const [leftType, ids] of Object.entries(expected)) {
    const list = await listSirahAdmin(new URLSearchParams({ enrolment: "LEFT", leftType }));
    assert.deepEqual(list.rows.map((r) => r.id).sort(), [...ids].sort(), leftType);
  }
  for (const leftType of ["MAYBE", "CARD_FAILED"]) await assert.rejects(listSirahAdmin(new URLSearchParams({ leftType })), /valid leaving type/);
});

test("the left rule reads the same on a loaded order and in Prisma, on every shape", async () => {
  const { sirahCardFailedOwes, sirahCardFailedOwesWhere, sirahHasEnded, sirahEndedWhere, sirahHasLeft, sirahLeftWhere, SIRAH_LEFT_CHOICES } = await import("../lib/sirah/left-students");
  const { matches } = await import("./fixtures/fake-prisma");
  const now = new Date(), past = new Date(now.getTime() - 1000), future = new Date(now.getTime() + 86_400_000);
  for (const enrolmentState of ["PENDING", "ACTIVE", "COMPLETED", "CANCELLED"]) for (const cancelledAt of [null, past]) for (const accessEndsAt of [null, past, now, future])
    for (const leftType of [null, ...SIRAH_LEFT_CHOICES]) for (const leftReason of [null, "Note"]) for (const method of [null, "STRIPE", "JAZZCASH"]) for (const paymentState of ["PAID", "UNPAID", "FAILED"]) {
      const o = { enrolmentState, cancelledAt, accessEndsAt, leftType, leftReason, method, paymentState };
      const shape = JSON.stringify(o);
      assert.equal(matches(o, sirahLeftWhere(now)), sirahHasLeft(o, now), shape);
      assert.equal(matches(o, sirahEndedWhere(now)), sirahHasEnded(o, now), shape);
      assert.equal(matches(o, sirahCardFailedOwesWhere(now)), sirahCardFailedOwes(o, now), shape);
      assert.ok(!(sirahHasLeft(o, now) && sirahCardFailedOwes(o, now)), shape);
    }
});

test("a still-continuing student is Pending, is in needs attention, and can be changed to left and back", async () => {
  const { sirahLeftWhere } = await import("../lib/sirah/left-students");
  const save = (orderId: string, leftType: string | null, reason?: string) =>
    leftReasonPost(req("/api/admin/sirah/left-reason", { superAdmin: true }, { orderId, leftType, reason }));
  const list = async (params: Record<string, string>) =>
    (await listSirahAdmin(new URLSearchParams({ partner: "direct", ...params }))).rows.map((r) => r.id).sort();
  const check = async (left: string[], pending: string[]) => {
    const counts = await sirahOverviewCounts();
    assert.deepEqual(await list({ enrolment: "LEFT" }), [...left].sort());
    assert.deepEqual(await list({ enrolment: "OWES_NO_ACCESS" }), [...pending].sort());
    assert.deepEqual(await list({ payment: "NEEDS_ATTENTION" }), [...pending].sort());
    assert.deepEqual([counts.left, counts.owesNoAccess, counts.needsReview], [left.length, pending.length, pending.length]);
  };
  const failed = order({ enrolmentState: "CANCELLED", partnerCode: null, paymentState: "FAILED" }).id;
  const paid = order({ enrolmentState: "CANCELLED", partnerCode: null, paymentState: "PAID" }).id;
  await check([paid], [failed]);
  const before = { ...sirahOrderRow(paid) };
  assert.equal((await save(paid, "STILL_CONTINUING")).status, 200);
  await check([], [failed, paid]);
  // Only the staff note changed.
  const after = { ...sirahOrderRow(paid) };
  for (const row of [before, after] as Row[]) for (const key of ["leftType", "leftReason", "leftReasonBy", "leftReasonAt", "updatedAt"]) delete row[key];
  assert.deepEqual(after, before);
  // Staff's reason wins over the failed card, as a type or only as text.
  assert.equal((await save(failed, "LEFT_BY_CHOICE")).status, 200);
  await check([failed], [paid]);
  assert.equal((await save(failed, null, "Did not come back")).status, 200);
  await check([failed], [paid]);
  assert.equal((await save(failed, "CARD_FAILED")).status, 200);
  await check([], [failed, paid]);
  // Removed after no reply: left, with no note needed.
  assert.equal((await save(failed, "NO_RESPONSE", "")).status, 200);
  assert.deepEqual([sirahOrderRow(failed).leftType, sirahOrderRow(failed).leftReason], ["NO_RESPONSE", null]);
  await check([failed], [paid]);
  assert.equal((await save(failed, "CARD_FAILED")).status, 200);
  // Active and paid again: the old marker counts for nothing.
  Object.assign(sirahOrderRow(paid), { enrolmentState: "ACTIVE", cancelledAt: null });
  await check([], [failed]);
  // In SQL a comparison with NULL is NULL: the filter must name NULL itself.
  const where = JSON.stringify(sirahLeftWhere(new Date(0)));
  for (const part of ['"leftType":{"not":null,"notIn"', '{"leftType":null,"leftReason":{"not":null}}', '{"method":null}', '"accessEndsAt":{"not":null,"lte"']) assert.ok(where.includes(part), part);
});

test("overdue monthly plans leave out students who have left, but keep a still-continuing one", async () => {
  const { GET } = await import("../app/api/admin/sirah/overdue-plans/route");
  const withPlan = (overrides: Row) => {
    const { id } = order({ plan: "MONTHLY", method: "JAZZCASH", ...overrides });
    table("sirahPaymentPlan").push({ id: randomUUID(), orderId: id, firstDueAt: new Date("2026-11-07T00:00:00Z"), billingDay: 7, monthlyMinor: 1000, arrearsPartMinor: 0, openingArrearsMinor: 0, changeAt: null, nextMonthlyMinor: null, nextArrearsMinor: null });
    return id;
  };
  const owing = [withPlan({}), withPlan({ ...sweptAway(), leftType: "STILL_CONTINUING" })];
  withPlan({ enrolmentState: "CANCELLED" });
  withPlan(sweptAway());
  const response = await GET(req("/api/admin/sirah/overdue-plans", { superAdmin: true }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).rows.map((row: { id: string }) => row.id).sort(), [...owing].sort());
});

test("a leaving type saves with or without a reason, for every kind of left student", async () => {
  const send = (body: unknown) => leftReasonPost(req("/api/admin/sirah/left-reason", { superAdmin: true }, body));
  for (const state of [{ enrolmentState: "CANCELLED" }, sweptAway()]) {
    const o = order({ ...state, paymentState: "FAILED" });
    const before = { ...sirahOrderRow(o.id) };
    assert.equal((await send({ orderId: o.id, reason: "", leftType: "CARD_FAILED" })).status, 200);
    assert.deepEqual([sirahOrderRow(o.id).leftType, sirahOrderRow(o.id).leftReason], ["CARD_FAILED", null]);
    // A reason alone (a page opened before this change) leaves the type.
    assert.equal((await send({ orderId: o.id, reason: "Card expired" })).status, 200);
    assert.deepEqual([sirahOrderRow(o.id).leftType, sirahOrderRow(o.id).leftReason], ["CARD_FAILED", "Card expired"]);
    assert.equal((await send({ orderId: o.id, reason: "Card expired", leftType: "LEFT_BY_CHOICE" })).status, 200);
    assert.equal((await (await send({ orderId: o.id, reason: "Card expired", leftType: "LEFT_BY_CHOICE" })).json()).changed, false);
    // Back to unmarked, keeping the reason.
    assert.equal((await send({ orderId: o.id, reason: "Card expired", leftType: null })).status, 200);
    assert.equal(sirahOrderRow(o.id).leftType, null);
    // Neither, an unknown type, the display-only guess, or a too-short reason.
    for (const bad of [{ reason: "", leftType: null }, {}, { leftType: "MAYBE" }, { leftType: "CARD_FAILED_UNCONFIRMED" }, { leftType: "OTHER", reason: "ab" }])
      assert.equal((await send({ orderId: o.id, ...bad })).status, 400, JSON.stringify(bad));
    const after = { ...sirahOrderRow(o.id) };
    for (const row of [before, after] as Row[]) for (const key of ["leftType", "leftReason", "leftReasonBy", "leftReasonAt", "updatedAt"]) delete row[key];
    assert.deepEqual(after, before, "every other order field is unchanged");
  }
  const staying = order({ ...sweptAway(), accessEndsAt: new Date(Date.now() + 86_400_000) });
  assert.equal((await send({ orderId: staying.id, leftType: "OTHER" })).status, 200, "cancelled with paid time left: a reason can be set");
  assert.equal((await send({ orderId: order({}).id, leftType: "OTHER" })).status, 409, "never cancelled: refused");
});

test("Left needs a recorded reason or access that is over, and matches the Students list it links to", async () => {
  const left = [order({ enrolmentState: "CANCELLED", partnerCode: null, cancelledAt: new Date() }), order({ enrolmentState: "CANCELLED", partnerCode: null, paymentState: "UNPAID", paidCount: 0 }), order({ ...sweptAway(), partnerCode: null })];
  const partner = order({ enrolmentState: "CANCELLED", partnerCode: "muslim-identity" });
  // Not left: excluded, archived.
  order({ enrolmentState: "CANCELLED", partnerCode: null, excludedAt: new Date() });
  order({ enrolmentState: "CANCELLED", partnerCode: null, archivedAt: new Date() });
  left.push(
    order({ enrolmentState: "ACTIVE", partnerCode: null, cancelledAt: new Date(), leftType: "LEFT_BY_CHOICE" }), // staff say so
    order({ ...sweptAway(), partnerCode: null, accessEndsAt: new Date(Date.now() + 86_400_000) }), // paused, so no access
    order({ ...sweptAway(), partnerCode: null, accessEndsAt: null }),
  );
  // Only future payments stopped, access open: still Active.
  order({ enrolmentState: "ACTIVE", partnerCode: null, cancelledAt: new Date() });
  order({ enrolmentState: "ACTIVE", partnerCode: null, cancelledAt: new Date(), accessEndsAt: new Date(Date.now() + 86_400_000) });
  // Never cancelled: not left.
  order({ ...sweptAway(), partnerCode: null, cancelledAt: null });
  // The Students page opens on direct students, as the Overview counts them.
  for (const [source, ids] of [["direct", left.map((o) => o.id)], ["muslim-identity", [partner.id]]] as const) {
    const counts = await sirahOverviewCounts(undefined, source);
    const list = await listSirahAdmin(new URLSearchParams({ enrolment: "LEFT", partner: source }));
    assert.equal(counts.left, ids.length);
    assert.equal(list.total, counts.left);
    assert.deepEqual(list.rows.map((r) => r.id).sort(), [...ids].sort());
  }
});

test("a reason for leaving is saved and edited on a cancelled order, and touches nothing else", async () => {
  const manager = await sessionFor("SIRAH_REVIEWER");
  const o = order({ enrolmentState: "CANCELLED", cancelledAt: new Date() });
  const before = { ...sirahOrderRow(o.id) };
  const save = (as: As, reason: string) => leftReasonPost(req("/api/admin/sirah/left-reason", as, { orderId: o.id, reason }));
  const first = await save(manager, "  Exam season  ");
  assert.equal(first.status, 200);
  assert.equal((await first.json()).leftReason, "Exam season");
  assert.equal(sirahOrderRow(o.id).leftReasonBy, `reviewer:${manager.user.email}`);
  assert.ok(sirahOrderRow(o.id).leftReasonAt instanceof Date);
  assert.equal((await save({ superAdmin: true }, "Moved abroad")).status, 200);
  const after = { ...sirahOrderRow(o.id) };
  assert.equal(after.leftReason, "Moved abroad");
  assert.notEqual(after.leftReasonBy, `reviewer:${manager.user.email}`);
  // Saving the same text again changes nothing and is not logged again.
  assert.equal((await (await save(manager, "Moved abroad")).json()).changed, false);
  const logged = table("moderationAuditLog").filter((a) => a.action === "LEFT_REASON_SAVED");
  assert.deepEqual(logged.map((a) => [a.subjectId, JSON.parse(String(a.detail))]), [
    [o.id, { reason: "Exam season", leftType: null, previous: { reason: null, leftType: null } }],
    [o.id, { reason: "Moved abroad", leftType: null, previous: { reason: "Exam season", leftType: null } }],
  ]);
  for (const row of [before, after]) for (const key of ["leftReason", "leftReasonBy", "leftReasonAt", "updatedAt"]) delete row[key];
  assert.deepEqual(after, before, "every other order field is unchanged");
  assert.equal(table("sirahNotification").length, 0, "no email is queued");
  // Staff see it in the list; the student's own order never carries it.
  const listed = await listSirahAdmin(new URLSearchParams({ enrolment: "CANCELLED" }));
  assert.equal(listed.rows[0].leftReason, "Moved abroad");
  const { publicSirahOrder } = await import("../services/sirah-registration.service");
  const own = JSON.stringify(await publicSirahOrder(o.id, String(before.userId)));
  assert.doesNotMatch(own, /leftReason|Moved abroad/);
});

test("the reason for leaving is refused unless cancelled, valid, authorised and same-origin", async () => {
  const cancelled = order({ enrolmentState: "CANCELLED" });
  const send = (as: As, body: unknown) => leftReasonPost(req("/api/admin/sirah/left-reason", as, body)).then((r) => r.status);
  const admin = { superAdmin: true };
  const reason = "Moved abroad";
  for (const enrolmentState of ["PENDING", "ACTIVE", "COMPLETED"]) {
    const other = order({ enrolmentState });
    assert.equal(await send(admin, { orderId: other.id, reason }), 409, enrolmentState);
    assert.equal(sirahOrderRow(other.id).leftReason, null);
  }
  assert.equal(await send(admin, { orderId: order({ enrolmentState: "CANCELLED", archivedAt: new Date() }).id, reason }), 404);
  assert.equal(await send(admin, { orderId: "missing", reason }), 404);
  for (const bad of ["", " ab ", "x".repeat(501)]) assert.equal(await send(admin, { orderId: cancelled.id, reason: bad }), 400);
  assert.equal(await send(admin, { orderId: cancelled.id, reason, enrolmentState: "ACTIVE" }), 400, "strict");
  for (const actor of [await sessionFor("SIRAH_VIEWER"), await sessionFor("STUDENT"), {}])
    assert.equal(await send(actor, { orderId: cancelled.id, reason }), 401);
  assert.equal(await send({ ...admin, origin: "https://evil.example" }, { orderId: cancelled.id, reason }), 403);
  assert.equal(sirahOrderRow(cancelled.id).leftReason, null);
  assert.equal(await send(admin, { orderId: cancelled.id, reason: "x".repeat(500) }), 200);
});

test("Access granted (pay later) lists only open grants, with an Enrolment filter still applied", async () => {
  const day = 24 * 60 * 60 * 1000;
  const open = order({ paymentState: "UNPAID", graceAccessUntil: new Date(Date.now() + 10 * day), graceAccessReason: "Pays on the 25th" });
  order({ paymentState: "UNPAID", graceAccessUntil: new Date(Date.now() - day), graceAccessReason: "Expired" });
  // A lapsed student moved to PENDING: the open grant still gives access.
  const pending = order({ paymentState: "UNPAID", enrolmentState: "PENDING", graceAccessUntil: new Date(Date.now() + 10 * day) });
  order({ paymentState: "UNPAID", enrolmentState: "CANCELLED", graceAccessUntil: new Date(Date.now() + 10 * day) });
  order();
  const granted = await listSirahAdmin(new URLSearchParams({ payment: "GRACE_ACCESS" }));
  assert.deepEqual(granted.rows.map((r) => r.id).sort(), [open.id, pending.id].sort());
  assert.equal(granted.rows.find((r) => r.id === open.id)?.graceAccessReason, "Pays on the 25th");
  const pendingOnly = await listSirahAdmin(new URLSearchParams({ payment: "GRACE_ACCESS", enrolment: "PENDING" }));
  assert.deepEqual(pendingOnly.rows.map((r) => r.id), [pending.id]);
});

test("grace can be granted to a lapsed PENDING student, never a cancelled or excluded one; payments untouched", async () => {
  const { setSirahGraceAccess } = await import("../services/sirah-grace-access.service");
  const now = new Date("2026-12-16T12:00:00+05:00");
  // Explicit nulls: the fake Prisma fills a selected field missing from the row with [].
  const blank = { graceAccessUntil: null, graceAccessReason: null, graceAccessGrantedBy: null, cancelledAt: null, excludedAt: null, programmeEnd: null };
  const row = (overrides: Row = {}) => order({ ...blank, ...overrides });
  const grant = (orderId: string) => setSirahGraceAccess({ action: "GRANT", orderId, until: "2026-12-25", reason: "Pays on the 25th" }, "staff@example.test", now);
  const pending = row({
    paymentState: "UNPAID", enrolmentState: "PENDING", paidCount: 1, accessEndsAt: new Date("2026-12-14T00:00:00+05:00"),
    nextBillingAt: new Date("2026-12-07T00:00:00+05:00"),
  });
  const before = { ...sirahOrderRow(pending.id) };
  const result = await grant(pending.id);
  assert.equal(result.changed, true);
  const after = sirahOrderRow(pending.id);
  assert.equal((after.graceAccessUntil as Date).toISOString(), "2026-12-25T18:59:59.999Z");
  for (const key of ["paymentState", "enrolmentState", "paidCount", "paidMinor", "nextBillingAt", "accessEndsAt", "revision"])
    assert.deepEqual(after[key], before[key], `${key} unchanged`);
  for (const state of ["ACTIVE", "COMPLETED"]) assert.equal((await grant(row({ enrolmentState: state }).id)).changed, true, state);
  await assert.rejects(grant(row({ enrolmentState: "CANCELLED" }).id), /cancelled/);
  await assert.rejects(grant(row({ enrolmentState: "ACTIVE", cancelledAt: now }).id), /cancelled/);
  await assert.rejects(grant(row({ enrolmentState: "PENDING", excludedAt: now }).id), /excluded/);
  await assert.rejects(grant(row({ enrolmentState: "PENDING", archivedAt: now }).id), /not found/);
});

/* ---------- Delegated Admin (RoleGrant ADMIN_FULL) ---------- */

const grantAdmin = (userId: string) =>
  table("roleGrant").push({ id: randomUUID(), userId, role: "ADMIN_FULL", grantedBy: "env:super-admin", grantedAt: new Date(), revokedAt: null, revokedBy: null });
const adminSession = async () => {
  const s = await sessionFor("STUDENT");
  grantAdmin(s.user.id);
  return s;
};
const auditRows = () => table("moderationAuditLog");

test("Admin resolves only from an active ADMIN_FULL grant, never from User.role ADMIN", async () => {
  const admin = await adminSession();
  const access = await getSirahWorkspaceAccess(req("/", admin));
  assert.equal(access?.role, "SUPER_ADMIN");
  assert.equal(access?.actor.role, "ADMIN");
  assert.equal(access?.actor.email, admin.user.email);
  assert.equal(access?.superAdmin, false);
  assert.equal(access?.canManageAdmins, false);
  assert.equal(access?.canManageAccess, true);
  // The leftover enum value grants nothing.
  const legacy = await sessionFor("ADMIN");
  assert.equal(await getSirahWorkspaceAccess(req("/", legacy)), null);
  // Nor does a bare "ADMIN" grant, or a revoked ADMIN_FULL one.
  const bare = await sessionFor("STUDENT");
  table("roleGrant").push({ id: randomUUID(), userId: bare.user.id, role: "ADMIN", grantedBy: "x", grantedAt: new Date(), revokedAt: null, revokedBy: null });
  assert.equal(await getSirahWorkspaceAccess(req("/", bare)), null);
  const revoked = await sessionFor("STUDENT");
  table("roleGrant").push({ id: randomUUID(), userId: revoked.user.id, role: "ADMIN_FULL", grantedBy: "x", grantedAt: new Date(), revokedAt: new Date(), revokedBy: "x" });
  assert.equal(await getSirahWorkspaceAccess(req("/", revoked)), null);
});

test("only the Super Admin grants or removes Admin; each change is logged as SUPER_ADMIN", async () => {
  const sup = { superAdmin: true };
  const target = user("STUDENT");
  const granted = await accessPost(req("/api/admin/sirah/access", sup, { action: "GRANT_ADMIN", email: target.email }));
  assert.equal(granted.status, 200, await granted.clone().text());
  assert.equal(table("roleGrant").filter((g) => g.userId === target.id && g.role === "ADMIN_FULL" && !g.revokedAt).length, 1);
  const row = auditRows().find((r) => r.action === "ADMIN_ROLE_GRANTED")!;
  assert.deepEqual([row.actorRole, row.actorPrincipalId, row.subjectType, row.subjectId], ["SUPER_ADMIN", "env:admin-api", "user", target.id]);
  // No account: refused, nothing created. Protected Super Admin email: refused.
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "GRANT_ADMIN", email: "nobody@example.test" }))).status, 409);
  assert.equal(table("user").some((u) => u.email === "nobody@example.test"), false);
  user("STUDENT", SUPER_EMAIL);
  assert.equal((await accessPost(req("/api/admin/sirah/access", sup, { action: "GRANT_ADMIN", email: SUPER_EMAIL }))).status, 409);
  const removed = await accessPost(req("/api/admin/sirah/access", sup, { action: "REVOKE_ADMIN", userId: target.id }));
  assert.equal(removed.status, 200);
  assert.equal(table("roleGrant").filter((g) => g.userId === target.id && !g.revokedAt).length, 0);
  assert.equal(auditRows().filter((r) => r.action === "ADMIN_ROLE_REVOKED" && r.actorRole === "SUPER_ADMIN").length, 1);
});

test("an Admin cannot grant or remove Admin, for others or themselves", async () => {
  const admin = await adminSession();
  const other = await adminSession();
  const plain = user("STUDENT");
  const before = table("roleGrant").length;
  assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action: "GRANT_ADMIN", email: plain.email }))).status, 403);
  assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action: "REVOKE_ADMIN", userId: other.user.id }))).status, 403);
  assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action: "REVOKE_ADMIN", userId: admin.user.id }))).status, 403);
  assert.equal(table("roleGrant").length, before);
  assert.ok(table("roleGrant").every((g) => !g.revokedAt));
  assert.equal(auditRows().length, 0);
  // The list is readable, but the Admin controls are not offered.
  const list = await accessGet(req("/api/admin/sirah/access", admin));
  assert.equal(list.status, 200);
  assert.equal((await list.json()).canManageAdmins, false);
});

test("an Admin manages Managers and Community Leads, logged as ADMIN, but never themselves or another Admin", async () => {
  const admin = await adminSession();
  const added = await accessPost(req("/api/admin/sirah/access", admin, { action: "ADD_LEAD", email: "lead.by.admin@example.test", fullName: "Lead By Admin" }));
  assert.equal(added.status, 200, await added.clone().text());
  const lead = table("user").find((u) => u.email === "lead.by.admin@example.test")!;
  assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action: "PROMOTE", userId: lead.id }))).status, 200);
  assert.equal(lead.role, "SIRAH_REVIEWER");
  const rows = auditRows().filter((r) => r.actorRole === "ADMIN");
  assert.deepEqual(rows.map((r) => r.action).sort(), ["TEAM_ADD_LEAD", "TEAM_PROMOTE"]);
  assert.ok(rows.every((r) => r.actorEmail === admin.user.email && r.actorPrincipalId === admin.user.id));
  // The existing access audit still records the change too.
  assert.equal(table("sirahAccessAudit").filter((r) => r.actor === `delegated-admin:${admin.user.email}`).length, 2);

  // Another Admin who is also a Manager: cannot be demoted, revoked or reset by an Admin.
  const otherAdmin = user("SIRAH_REVIEWER");
  grantAdmin(otherAdmin.id as string);
  for (const action of ["DEMOTE", "REVOKE"])
    assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action, userId: otherAdmin.id }))).status, 403);
  assert.equal((await accessPost(req("/api/admin/sirah/access", admin, { action: "ADD_LEAD", email: otherAdmin.email, fullName: "Takeover" }))).status, 403);
  assert.deepEqual([otherAdmin.role, otherAdmin.status, otherAdmin.passwordHash], ["SIRAH_REVIEWER", "ACTIVE", "x"]);
  // Nor their own account.
  const selfLead = await sessionFor("SIRAH_VIEWER");
  grantAdmin(selfLead.user.id);
  assert.equal((await accessPost(req("/api/admin/sirah/access", selfLead, { action: "PROMOTE", userId: selfLead.user.id }))).status, 403);
  assert.equal(selfLead.user.role, "SIRAH_VIEWER");
});

test("an Admin runs enrolment actions (logged as ADMIN) but refunds stay with the Super Admin", async () => {
  const admin = await adminSession();
  const o = order({ paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", method: "BANK_TRANSFER", paidCount: 0, paidMinor: 0 });
  const approved = await enrolmentsPost(req("/api/admin/sirah", admin, { orderId: o.id, revision: 4, action: "APPROVE", verifiedTransfer: true }));
  assert.equal(approved.status, 200, await approved.clone().text());
  const row = auditRows().find((r) => r.action === "ENROLMENT_APPROVE")!;
  assert.deepEqual([row.actorRole, row.actorEmail, row.subjectType, row.subjectId], ["ADMIN", admin.user.email, "sirah_order", o.id]);
  // The per-order audit names the Admin, never the Super Admin.
  assert.ok(table("sirahAudit").some((a) => a.actor === `delegated-admin:${admin.user.email}`));
  assert.ok(!table("sirahAudit").some((a) => String(a.actor).startsWith("admin:") || String(a.actor).startsWith("admin-api:")));
  const refund = await enrolmentsPost(req("/api/admin/sirah", admin, { orderId: o.id, revision: sirahOrderRow(o.id).revision, action: "REFUND", note: "admin attempt" }));
  assert.equal(refund.status, 403);
  assert.equal(sirahOrderRow(o.id).paymentState, "PAID");
});

test("Super Admin actions are logged as SUPER_ADMIN, distinct from Admin", async () => {
  const o = order({ paymentState: "AWAITING_REVIEW", enrolmentState: "PENDING", method: "BANK_TRANSFER", paidCount: 0, paidMinor: 0 });
  const approved = await enrolmentsPost(req("/api/admin/sirah", { superAdmin: true }, { orderId: o.id, revision: 4, action: "APPROVE", verifiedTransfer: true }));
  assert.equal(approved.status, 200, await approved.clone().text());
  const row = auditRows().find((r) => r.action === "ENROLMENT_APPROVE")!;
  assert.deepEqual([row.actorRole, row.actorPrincipalId], ["SUPER_ADMIN", "env:admin-api"]);
});

test("Review Lead is given on Access and roles, keeps every Manager ability, and adds assigning", async () => {
  const sup = { superAdmin: true };
  const post = (as: As, action: string, userId: string) => accessPost(req("/api/admin/sirah/access", as, { action, userId }));
  const { user: target, session } = await sessionFor("SIRAH_REVIEWER");
  const access = async () => (await getSirahWorkspaceAccess(req("/", { session })))!;
  const before = await access();
  assert.equal((await post(sup, "GRANT_REVIEW_LEAD", target.id)).status, 200);
  const after = await access();
  assert.equal(after.actor.role, "REVIEW_LEAD");
  assert.deepEqual({ ...after, actor: null }, { ...before, actor: null, canAssignReviewers: true }, "nothing lost");
  const list = await (await accessGet(req("/api/admin/sirah/access", sup))).json();
  assert.equal(list.rows.find((r: Row) => r.id === target.id).roleLabel, "Review Lead");
  // Not for Community Leads or students, and never given by a Manager or a Review Lead.
  assert.equal((await post(sup, "GRANT_REVIEW_LEAD", user("SIRAH_VIEWER").id)).status, 409);
  assert.equal((await post(sup, "GRANT_REVIEW_LEAD", user("STUDENT").id)).status, 409);
  assert.equal((await post({ session }, "GRANT_REVIEW_LEAD", user("SIRAH_REVIEWER").id)).status, 401);
  // Back to Manager; a second removal is refused.
  assert.equal((await post(sup, "REVOKE_REVIEW_LEAD", target.id)).status, 200);
  assert.equal((await access()).actor.role, "MANAGER");
  assert.equal((await post(sup, "REVOKE_REVIEW_LEAD", target.id)).status, 409);
  // Demoted outright, the role does not come back with a later promotion.
  await post(sup, "GRANT_REVIEW_LEAD", target.id);
  assert.equal((await post(sup, "DEMOTE", target.id)).status, 200);
  assert.equal((await post(sup, "PROMOTE", target.id)).status, 200);
  assert.equal((await access()).actor.role, "MANAGER");
  assert.deepEqual(table("sirahAccessAudit").map((r) => [r.action, r.fromRole, r.toRole]), [
    ["PROMOTE", "SIRAH_REVIEWER", "REVIEW_LEAD"], ["DEMOTE", "REVIEW_LEAD", "SIRAH_REVIEWER"], ["PROMOTE", "SIRAH_REVIEWER", "REVIEW_LEAD"],
    ["DEMOTE", "REVIEW_LEAD", "SIRAH_VIEWER"], ["PROMOTE", "SIRAH_VIEWER", "SIRAH_REVIEWER"],
  ]);
});
