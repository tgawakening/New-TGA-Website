import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, mock } from "node:test";
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
class SirahError extends Error { constructor(message: string, public status = 400) { super(message); } }
let superAdmin = false;
let acted = 0;
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: { SirahError } });
mock.module(file("../lib/sirah/http.ts"), { namedExports: {
  checkSirahOrigin: () => {}, sirahAdmin: async () => "admin:owner", sirahReadAccess: async () => ({}),
  privateJson: (data: unknown) => Response.json(data),
  sirahResponseError: (error: unknown) => Response.json({ error: (error as Error).message }, { status: (error as SirahError).status || 500 }),
} });
mock.module(file("../services/sirah-admin.service.ts"), { namedExports: {
  listSirahAdmin: async () => ({}), listSirahAdminForCsv: async () => [], sirahCsv: () => "",
  actOnSirahOrder: async () => { acted++; return { cleared: true }; },
} });
mock.module(file("../lib/auth/sirah-workspace.ts"), { namedExports: { getSirahWorkspaceAccess: async () => ({ role: superAdmin ? "SUPER_ADMIN" : "MANAGER", canManageEnrolments: true }) } });
mock.module(file("../lib/auth/admin.ts"), { namedExports: { requireAdminAccess: () => superAdmin ? null : new Response(null, { status: 401 }) } });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => ({ email: "manager@example.test" }) } });
let post: (request: Request) => Promise<Response>;
before(async () => { ({ POST: post } = await import("../app/api/admin/sirah/route")); });
const request = () => new Request("https://example.test/api/admin/sirah", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: "order", revision: 1, action: "CLEAR_REDUCED_FEE", note: "Correction" }) });
test("manager cannot clear, even with a crafted request; super admin can", async () => {
  superAdmin = false; assert.equal((await post(request())).status, 403); assert.equal(acted, 0);
  superAdmin = true; assert.equal((await post(request())).status, 200); assert.equal(acted, 1);
});
