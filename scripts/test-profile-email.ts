/**
 * Changing the account email through PATCH /api/profile, against an in-memory
 * Prisma stand-in (no database, no network).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { before, beforeEach, mock } from "node:test";
import bcrypt from "bcryptjs";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";

installFakePrisma();
const TOKEN = "session-token";
mock.module("next/headers", {
  namedExports: { cookies: async () => ({ get: (name: string) => (name === "ga_session" ? { value: TOKEN } : undefined) }) },
});

let route: typeof import("../app/api/profile/route");
let auth: typeof import("../services/auth.service");
before(async () => {
  route = await import("../app/api/profile/route");
  auth = await import("../services/auth.service");
});

const verifiedAt = new Date("2026-01-01T00:00:00.000Z");
beforeEach(async () => {
  tables.clear();
  process.env.ADMIN_DASHBOARD_EMAIL = "boss@example.test";
  const user = { id: "u1", email: "amina@example.test", fullName: "Amina Khan", role: "STUDENT", status: "ACTIVE", emailVerifiedAt: verifiedAt, passwordHash: await bcrypt.hash("password", 4) };
  table("user").push(user, { id: "u2", email: "taken@example.test", fullName: "Other", role: "STUDENT", status: "ACTIVE" });
  // getCurrentUser includes the user: the same row object, as a join would give.
  table("session").push({ id: "s1", userId: "u1", user, tokenHash: createHash("sha256").update(TOKEN).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000) });
  table("sirahOrder").push({ id: "o1", userId: "u1" });
  table("zoomHost").push({ id: "h1", email: "teacher@example.test", active: true });
});

const patch = async (over: Record<string, unknown> = {}) => {
  const response = await route.PATCH(new Request("https://tga.example/api/profile", {
    method: "PATCH",
    body: JSON.stringify({ fullName: "Amina K", phoneCountryCode: "+44", phoneNumber: "7700900123", countryCode: "GB", countryName: "United Kingdom", timezone: "", email: "amina@example.test", ...over }),
  }));
  return { status: response.status, body: await response.json() };
};
const me = () => table("user").find((u) => u.id === "u1")!;
const audit = () => table("moderationAuditLog");

test("a fresh email is normalised, saved and audited; session, orders and verification are untouched", async () => {
  const result = await patch({ email: "  New.Amina@Example.test " });
  assert.equal(result.status, 200);
  assert.equal(result.body.email, "new.amina@example.test");
  assert.equal(me().email, "new.amina@example.test");
  assert.equal(me().emailVerifiedAt, verifiedAt);
  assert.equal(table("session").length, 1);
  assert.equal(table("sirahOrder")[0].userId, "u1");
  assert.equal(audit().length, 1);
  assert.equal(audit()[0].actorPrincipalId, "u1");
  assert.deepEqual(JSON.parse(audit()[0].detail as string), { from: "amina@example.test", to: "new.amina@example.test" });
  assert.equal((await auth.loginWithEmailPassword({ email: "new.amina@example.test", password: "password" })).id, "u1");
  await assert.rejects(auth.loginWithEmailPassword({ email: "amina@example.test", password: "password" }));
});

test("an unchanged email (any case) saves the other fields with no audit row", async () => {
  assert.equal((await patch({ email: "AMINA@example.test" })).status, 200);
  assert.equal(me().fullName, "Amina K");
  assert.equal(audit().length, 0);
});

test("an email in use is a 409 and changes nothing", async () => {
  const result = await patch({ email: "Taken@example.test" });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "That email is already in use by another account.");
  assert.equal(me().email, "amina@example.test");
  assert.equal(me().fullName, "Amina Khan");
  assert.equal(audit().length, 0);
});

test("a student cannot take a teacher's or the Super Admin's email", async () => {
  for (const email of ["teacher@example.test", "boss@example.test"]) assert.equal((await patch({ email })).status, 409);
  assert.equal(me().email, "amina@example.test");
});

test("a teacher cannot move off the email that gives them access, but can edit other fields", async () => {
  me().email = "teacher@example.test";
  assert.equal((await patch({ email: "fresh@example.test" })).status, 403);
  assert.equal((await patch({ email: "teacher@example.test" })).status, 200);
  assert.equal(me().email, "teacher@example.test");
});

test("an invalid email is a 400 with a field message", async () => {
  const result = await patch({ email: "nope" });
  assert.equal(result.status, 400);
  assert.deepEqual(result.body.details.fieldErrors.email, ["Enter a valid email address."]);
});
