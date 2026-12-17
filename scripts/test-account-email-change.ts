/**
 * A teacher changing their own sign-in email, against an in-memory Prisma
 * stand-in with Resend mocked at fetch (no database, no network).
 *   node --conditions=react-server --import tsx --test scripts/test-account-email-change.ts
 */
import assert from "node:assert/strict";
import test, { before, beforeEach, afterEach } from "node:test";
import bcrypt from "bcryptjs";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
import { resetRateLimitsForTests } from "../lib/rate-limit";

installFakePrisma();

let svc: typeof import("../services/account-email.service");
let reset: typeof import("../services/password-reset.service");
let schedule: typeof import("../lib/lms/schedule");
let access: typeof import("../lib/lms/access");
let startRoute: typeof import("../app/confirm-email-change/start/route");
before(async () => {
  svc = await import("../services/account-email.service");
  reset = await import("../services/password-reset.service");
  schedule = await import("../lib/lms/schedule");
  access = await import("../lib/lms/access");
  startRoute = await import("../app/confirm-email-change/start/route");
});

const now = new Date("2026-12-17T12:00:00.000Z");
const MIN = 60_000;
const originalFetch = global.fetch;
let mails: { to: string; text: string; subject: string }[] = [];
const tokenFrom = (text: string) => /token=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? null;
const teacher = { id: "u_teacher", email: "teacher@example.test" };

beforeEach(async () => {
  tables.clear();
  resetRateLimitsForTests();
  mails = [];
  Object.assign(process.env, { RESEND_API_KEY: "re_test", EMAIL_FROM: "TGA <noreply@example.test>", NEXT_PUBLIC_APP_URL: "https://tga.example", ADMIN_DASHBOARD_EMAIL: "owner@example.test" });
  global.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    mails.push({ to: body.to[0], text: body.text, subject: body.subject });
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200 });
  }) as typeof fetch;
  table("user").push(
    { id: teacher.id, email: teacher.email, fullName: "Ustadh Teacher", role: "STUDENT", status: "ACTIVE", passwordHash: await bcrypt.hash("right-password", 4), emailVerifiedAt: null },
    { id: "u_other", email: "taken@example.test", fullName: "Other", role: "STUDENT", status: "ACTIVE", passwordHash: "x" },
  );
  table("zoomHost").push(
    { id: "host_bc", zoomUserId: "z1", email: "Teacher@Example.test", active: true, licensed: true, revenuePartner: true, userId: null },
    { id: "host_x", zoomUserId: "z2", email: "otherhost@example.test", active: true, licensed: true, revenuePartner: false, userId: null },
  );
  // lmsSessionsAvailable() reads these tables; they only need to exist.
  table("lmsSession").push({ id: "ls1", zoomHostId: "host_bc", cohortId: "SIRAH" });
  table("session").push({ id: "s1", userId: teacher.id, tokenHash: "h1", expiresAt: new Date(now.getTime() + 86_400_000) }, { id: "s2", userId: teacher.id, tokenHash: "h2", expiresAt: new Date(now.getTime() + 86_400_000) });
});
afterEach(() => { global.fetch = originalFetch; });

const ask = (newEmail: string, currentPassword = "right-password", at = now) => svc.requestEmailChange(teacher.id, { newEmail, currentPassword }, { now: at });
const user = () => table("user").find((row) => row.id === teacher.id)!;

test("host matching: an unpinned host by email; a pinned host only by its account, never by email", () => {
  const host = { email: "teacher@example.test", active: true, userId: null as string | null };
  assert.equal(access.isAssignedHost({ id: "anyone", email: " TEACHER@example.test " }, host), true);
  host.userId = teacher.id;
  assert.equal(access.isAssignedHost({ id: "someone_else", email: "teacher@example.test" }, host), false, "the old email alone no longer carries the host");
  assert.equal(access.isAssignedHost({ id: teacher.id, email: "new@example.test" }, host), true);
  assert.equal(access.isAssignedHost({ id: teacher.id, email: "new@example.test" }, { ...host, active: false }), false);
  assert.equal(access.isAssignedHost(null, host), false);
});

test("identity is verified first: no password, a wrong one, or too many tries change nothing", async () => {
  assert.deepEqual(await ask("new@example.test", ""), { ok: false, error: "Enter your current password." });
  assert.deepEqual(await ask("new@example.test", "wrong"), { ok: false, error: "Current password is incorrect." });
  assert.equal(table("accountEmailChange").length, 0);
  assert.equal(mails.length, 0);
  // "Already in use" is told only after the password is right.
  assert.deepEqual(await ask("taken@example.test", "wrong"), { ok: false, error: "Current password is incorrect." });
});

test("the new address is refused when another account, the Super Admin or an unpinned Zoom host already uses it", async () => {
  for (const email of ["taken@example.test", "TAKEN@example.test", "owner@example.test", "otherhost@example.test"]) {
    const result = await ask(email);
    assert.equal(result.ok, false, email);
  }
  assert.deepEqual(await ask("teacher@example.test"), { ok: false, error: "That is already your sign-in email." });
  assert.deepEqual(await ask("not-an-email"), { ok: false, error: "Enter a valid email address." });
  assert.equal(table("accountEmailChange").length, 0);
});

test("a request emails a one-time link to the NEW address only, notifies the old one, and changes nothing yet", async () => {
  const result = await ask("  New@Example.test ");
  assert.deepEqual(result, { ok: true, newEmail: "new@example.test" });
  const confirm = mails.find((mail) => mail.to === "new@example.test")!;
  const token = tokenFrom(confirm.text)!;
  assert.ok(confirm.text.includes(`https://tga.example/confirm-email-change/start?token=${token}`));
  assert.ok(mails.some((mail) => mail.to === teacher.email && !tokenFrom(mail.text)), "the old address is told, without the link");
  assert.equal(mails.filter((mail) => tokenFrom(mail.text)).length, 1, "the link goes to one address only");
  const row = table("accountEmailChange")[0];
  assert.equal(row.tokenHash, svc.hashEmailChangeToken(token));
  assert.notEqual(row.tokenHash, token);
  assert.equal((row.expiresAt as Date).getTime(), now.getTime() + 60 * MIN);
  assert.ok(!JSON.stringify(table("emailLog")).includes(token), "the email log never holds the link");
  // Sign-in is unchanged until confirmation.
  assert.equal(user().email, teacher.email);
  assert.equal(table("session").length, 2);
  assert.ok(table("moderationAuditLog").some((entry) => entry.action === "ACCOUNT_EMAIL_CHANGE_REQUESTED"));
});

test("opening the link changes nothing: it only moves the token into a page-scoped cookie", async () => {
  await ask("new@example.test");
  const token = tokenFrom(mails.find((mail) => mail.to === "new@example.test")!.text)!;
  const response = startRoute.GET(new Request(`https://tga.example/confirm-email-change/start?token=${token}`));
  assert.equal(response.status, 303);
  assert.match(response.headers.get("location") ?? "", /\/confirm-email-change$/);
  assert.match(response.headers.get("set-cookie") ?? "", /ga_email_change=.*Path=\/confirm-email-change.*HttpOnly/i);
  assert.equal(user().email, teacher.email);
});

test("confirming changes the email, keeps the teacher's classes and earnings, and the old email loses host access", async () => {
  assert.equal((await schedule.hostsForIdentity(teacher)).length, 1);
  await ask("new@example.test");
  const token = tokenFrom(mails.find((mail) => mail.to === "new@example.test")!.text)!;
  table("passwordResetToken").push({ id: "r1", userId: teacher.id, tokenHash: "x".repeat(64), expiresAt: new Date(now.getTime() + 30 * MIN), usedAt: null });
  mails = [];
  const result = await svc.confirmEmailChange(token, new Date(now.getTime() + 5 * MIN));
  assert.deepEqual(result, { ok: true, userId: teacher.id, newEmail: "new@example.test" });
  assert.equal(user().email, "new@example.test");
  assert.ok(user().emailVerifiedAt instanceof Date);
  // The Zoom host keeps its Zoom email and is pinned to the account.
  const host = table("zoomHost").find((row) => row.id === "host_bc")!;
  assert.equal(host.userId, teacher.id);
  assert.equal(host.email, "Teacher@Example.test");
  assert.equal(table("zoomHost").find((row) => row.id === "host_x")!.userId, null, "other hosts are untouched");
  // Same account on the new email: still the teacher (classes, cohorts, earnings scope).
  assert.deepEqual((await schedule.hostsForIdentity({ id: teacher.id, email: "new@example.test" })).map((row) => row.id), ["host_bc"]);
  // A new account that registers the old address gets nothing.
  assert.equal((await schedule.hostsForIdentity({ id: "u_newcomer", email: teacher.email })).length, 0);
  // Every session ends; reset links sent to the old inbox stop working; audited.
  assert.equal(table("session").filter((row) => row.userId === teacher.id).length, 0);
  assert.ok(table("passwordResetToken").every((row) => row.usedAt));
  const audit = table("moderationAuditLog").find((entry) => entry.action === "ACCOUNT_EMAIL_CHANGED")!;
  assert.deepEqual(JSON.parse(String(audit.detail)), { from: teacher.email, to: "new@example.test" });
  assert.deepEqual(mails.map((mail) => mail.to).sort(), ["new@example.test", teacher.email].sort());
  // Single use.
  assert.deepEqual(await svc.confirmEmailChange(token, new Date(now.getTime() + 6 * MIN)), { ok: false, reason: "invalid" });
});

test("expired, superseded, cancelled and malformed links confirm nothing", async () => {
  await ask("first@example.test");
  const first = tokenFrom(mails.find((mail) => mail.to === "first@example.test")!.text)!;
  await ask("second@example.test", "right-password", new Date(now.getTime() + MIN));
  const second = tokenFrom(mails.find((mail) => mail.to === "second@example.test")!.text)!;
  assert.deepEqual(await svc.confirmEmailChange(first, new Date(now.getTime() + 2 * MIN)), { ok: false, reason: "invalid" }, "only the newest link works");
  assert.deepEqual(await svc.confirmEmailChange(second, new Date(now.getTime() + 62 * MIN)), { ok: false, reason: "invalid" }, "expired");
  assert.deepEqual(await svc.confirmEmailChange("not-a-token"), { ok: false, reason: "invalid" });
  await ask("third@example.test", "right-password", new Date(now.getTime() + 3 * MIN));
  const third = tokenFrom(mails.find((mail) => mail.to === "third@example.test")!.text)!;
  await svc.cancelEmailChange(teacher.id, new Date(now.getTime() + 4 * MIN));
  assert.deepEqual(await svc.confirmEmailChange(third, new Date(now.getTime() + 5 * MIN)), { ok: false, reason: "invalid" }, "cancelled");
  assert.equal(user().email, teacher.email);
});

test("a password reset cancels a pending change", async () => {
  await ask("new@example.test");
  const token = tokenFrom(mails.find((mail) => mail.to === "new@example.test")!.text)!;
  await reset.requestPasswordReset(teacher.email, { now });
  const resetToken = tokenFrom(mails.filter((mail) => mail.to === teacher.email).at(-1)!.text)!;
  assert.equal((await reset.resetPassword(resetToken, "a-new-password", new Date(now.getTime() + MIN))).ok, true);
  assert.deepEqual(await svc.confirmEmailChange(token, new Date(now.getTime() + 2 * MIN)), { ok: false, reason: "invalid" });
  assert.equal(user().email, teacher.email);
});

test("if the new address is taken (or becomes a host's) before confirming, the change is refused", async () => {
  await ask("new@example.test");
  const token = tokenFrom(mails.find((mail) => mail.to === "new@example.test")!.text)!;
  table("user").push({ id: "u_late", email: "new@example.test", fullName: "Late", status: "ACTIVE", passwordHash: "x" });
  assert.deepEqual(await svc.confirmEmailChange(token, new Date(now.getTime() + MIN)), { ok: false, reason: "in_use" });
  assert.equal(user().email, teacher.email);
  assert.equal(table("zoomHost").find((row) => row.id === "host_bc")!.userId, null);
});

test("a request made from an email the account no longer has cannot be confirmed", async () => {
  await ask("new@example.test");
  const token = tokenFrom(mails.find((mail) => mail.to === "new@example.test")!.text)!;
  user().email = "changed-elsewhere@example.test";
  assert.deepEqual(await svc.confirmEmailChange(token, new Date(now.getTime() + MIN)), { ok: false, reason: "invalid" });
  assert.equal(user().email, "changed-elsewhere@example.test");
});

test("password guesses are limited per account", async () => {
  for (let i = 0; i < 5; i++) await ask("new@example.test", "wrong");
  assert.deepEqual(await ask("new@example.test"), { ok: false, error: "Too many attempts. Please wait a few minutes and try again." });
});

test("at most three confirmation emails per account per hour", async () => {
  for (let i = 0; i < 3; i++) assert.equal((await ask(`n${i}@example.test`, "right-password", new Date(now.getTime() + i * MIN))).ok, true);
  assert.equal((await ask("n4@example.test", "right-password", new Date(now.getTime() + 4 * MIN))).ok, false);
});
