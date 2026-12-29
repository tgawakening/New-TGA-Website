import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;

let admin: { role: "SUPER_ADMIN" | "ADMIN"; email: string | null } | null = null;
let sirah: { role: string } | null = null;
let billingRuns = 0;
mock.module("server-only", { namedExports: {} });
mock.module("next/navigation", { namedExports: { redirect: (url: string) => { throw Error(`redirect:${url}`); } } });
mock.module(file("../lib/auth/admin-actor.ts"), { namedExports: { resolveAdminActor: async () => admin } });
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => sirah, STAFF_ACTOR_LABELS: { SUPER_ADMIN: "Super Admin", ADMIN: "Admin" } } });
mock.module(file("../services/admin.service.ts"), { namedExports: { getAdminDashboardSnapshot: async () => ({}), getAdminNotifications: async () => [] } });
mock.module(file("../services/payment.service.ts"), { namedExports: { processDueManualSubscriptions: async () => { billingRuns++; }, reconcileMissingStripeSubscriptions: async () => { billingRuns++; } } });
mock.module(file("../components/admin/admin-dashboard.tsx"), { defaultExport: ({ initialTab }: { initialTab: string }) => React.createElement("div", null, `dashboard:${initialTab}`) });
mock.module(file("../components/admin/admin-login.tsx"), { defaultExport: () => React.createElement("div", null, "sign-in") });
mock.module(file("../components/admin/admin-logout-button.tsx"), { defaultExport: () => null });

async function open(params: { workspace?: string; tab?: string } = {}) {
  const { default: AdminPage } = await import("../app/admin/page");
  return renderToStaticMarkup(await AdminPage({ searchParams: Promise.resolve(params) }));
}

test("/admin shows a Super Admin and a delegated Admin every course, without running billing", async () => {
  for (const [role, label] of [["SUPER_ADMIN", "Super Admin"], ["ADMIN", "Admin"]] as const) {
    admin = { role, email: "a@example.test" };
    sirah = { role: "SUPER_ADMIN" };
    const html = await open();
    const links = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    assert.deepEqual(links, ["/admin/sirah/overview", "/admin?workspace=overview", "/admin?workspace=overview&tab=genmumin"]);
    for (const title of ["Sīrah: Beyond Chronology", "Prophetic Strategies", "Gen-Mumin"]) assert.ok(html.includes(`>${title}<`), title);
    assert.ok(html.includes(`>${label}<`));
  }
  assert.equal(billingRuns, 0);
});

test("the main dashboard keeps its tabs and gains genmumin", async () => {
  admin = { role: "SUPER_ADMIN", email: null };
  for (const [tab, expected] of [[undefined, "home"], ["scholarships", "scholarships"], ["genmumin", "genmumin"], ["nope", "home"]] as const)
    assert.ok((await open({ workspace: "overview", tab })).includes(`dashboard:${expected}<`), String(tab));
});

test("Managers and Community Leads go to the Sīrah workspace; signed-out visitors get the sign-in", async () => {
  admin = null;
  for (const role of ["MANAGER", "COMMUNITY_LEAD"]) {
    sirah = { role };
    await assert.rejects(open(), /redirect:\/admin\/sirah$/);
    await assert.rejects(open({ workspace: "overview" }), /redirect:\/admin\/sirah$/);
  }
  sirah = null;
  assert.ok((await open()).includes("sign-in"));
});
