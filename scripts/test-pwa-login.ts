/**
 * Signing in from the installed iOS app: the sign-in form must work before the
 * page's JavaScript is ready, keep a persistent cookie, and never depend on the
 * service worker's storage. In-memory Prisma: no database, no network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, beforeEach } from "node:test";
import vm from "node:vm";
import bcrypt from "bcryptjs";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";

installFakePrisma();
process.env.NEXT_PUBLIC_APP_URL = "https://www.tga-awakening.com";

let login: typeof import("../app/api/login/route");
let nextPath: typeof import("../lib/auth/login-next");
before(async () => {
  login = await import("../app/api/login/route");
  nextPath = await import("../lib/auth/login-next");
});
beforeEach(async () => {
  tables.clear();
  table("user").push({ id: "u1", email: "amina@example.test", fullName: "Amina", role: "STUDENT", status: "ACTIVE", passwordHash: await bcrypt.hash("right", 4) });
});

// request.url is the container's internal address in production.
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://www.tga-awakening.com" }) =>
  login.POST(new Request("http://localhost:8080/api/login", { method: "POST", body: new URLSearchParams(fields), headers }));
const sessionCookie = (response: Response) => response.headers.getSetCookie().find((c) => c.startsWith("ga_session="));

test("a form sign-in sets a persistent cookie on a redirect that stays on the same host", async () => {
  const response = await post({ email: "Amina@example.test", password: "right" });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/dashboard");
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const cookie = sessionCookie(response)!;
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=lax/i);
  const days = (Date.parse(/Expires=([^;]+)/i.exec(cookie)![1]) - Date.now()) / 86_400_000;
  assert.ok(days > 29 && days < 31, `expires in ${days} days`);
  assert.equal(table("session").length, 1);
});

test("both site hosts may submit the form; another site may not", async () => {
  const fields = { email: "amina@example.test", password: "right" };
  assert.ok(sessionCookie(await post(fields, { origin: "https://tga-awakening.com" })));
  for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }] as Record<string, string>[]) {
    const response = await post(fields, headers);
    assert.equal(response.headers.get("location"), "/login?error=failed");
    assert.equal(sessionCookie(response), undefined);
  }
});

test("a wrong password returns to sign-in with a message, keeping where they were going", async () => {
  const response = await post({ email: "amina@example.test", password: "wrong", next: "/classes?a=1" });
  const target = new URL(response.headers.get("location")!, "https://x.test");
  assert.equal(target.pathname, "/login");
  assert.equal(target.searchParams.get("next"), "/classes?a=1");
  assert.ok(nextPath.loginErrorMessage(target.searchParams.get("error")));
  assert.ok(!target.search.includes("wrong") && !target.search.includes("amina"));
  assert.equal(sessionCookie(response), undefined);
});

test("next only ever leads to a path on this site", () => {
  assert.equal(nextPath.safeNextPath("/seerah/register?order=1#pay"), "/seerah/register?order=1#pay");
  for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/.//evil.example", "javascript:alert(1)"])
    assert.equal(nextPath.safeNextPath(bad), "/dashboard", String(bad));
  assert.equal(nextPath.loginErrorMessage("constructor"), null);
});

test("the JSON sign-in is unchanged", async () => {
  const send = (password: string) =>
    login.POST(new Request("http://localhost:8080/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "amina@example.test", password }) }));
  const ok = await send("right");
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).next, "/dashboard");
  assert.match(sessionCookie(ok)!, /Expires=/i);
  assert.equal((await send("wrong")).status, 401);
});

/** Run the real worker with a stand-in Cache Storage and send it one request. */
async function throughWorker(cacheStorage: object, request: object) {
  const handlers: Record<string, (event: object) => void> = {};
  const context = {
    self: { addEventListener: (name: string, fn: (event: object) => void) => (handlers[name] = fn), location: { origin: "https://tga.test" }, registration: {} },
    caches: cacheStorage, URL, Response, Promise, Date, setTimeout,
    fetch: async () => Object.defineProperty(new Response("from network"), "type", { value: "basic" }),
  };
  vm.runInNewContext(readFileSync("lib/pwa/app-worker.js", "utf8"), context);
  let answer: Promise<Response> | undefined;
  handlers.fetch({
    request: { method: "GET", mode: "cors", headers: new Headers(), ...request },
    preloadResponse: Promise.resolve(undefined),
    respondWith: (value: Promise<Response>) => (answer = value),
    waitUntil: (value: Promise<unknown>) => void value.catch(() => undefined),
  });
  return answer ? (await answer).text() : null;
}

test("scripts and pages still load when the worker's storage fails", async () => {
  const quota = async () => { throw new Error("QuotaExceededError"); };
  const script = { url: "https://tga.test/_next/static/chunks/a.js" };
  const full = { open: async () => ({ match: async () => undefined, put: quota }), match: async () => undefined };
  const broken = { open: quota, match: quota };
  assert.equal(await throughWorker(full, script), "from network");
  assert.equal(await throughWorker(broken, script), "from network");
  assert.equal(await throughWorker(broken, { url: "https://tga.test/login", mode: "navigate" }), "from network");
});

test("the worker leaves sign-in requests alone", async () => {
  const none = { open: async () => assert.fail("cache used"), match: async () => assert.fail("cache used") };
  assert.equal(await throughWorker(none, { url: "https://tga.test/api/login", method: "POST", mode: "navigate" }), null);
  assert.equal(await throughWorker(none, { url: "https://tga.test/dashboard?_rsc=1" }), null);
});
