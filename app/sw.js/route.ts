import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { KILL_WORKER, pwaKilled } from "@/lib/pwa/kill";

/* The site-wide student app worker (scope "/"), served like the Sīrah Admin
 * worker (app/admin/sw.js/route.ts). Stamped with the deploy's revision, so
 * each deploy is a new worker with fresh caches. Dynamic, so the kill switch
 * (lib/pwa/kill.ts) is read on every request. Never cached by the browser
 * or a CDN: the browser must see a new deploy as soon as it checks. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REVISION = (process.env.TGA_BUILD_REVISION || "unknown").slice(0, 40);

export async function GET() {
  const headers = {
    "Content-Type": "application/javascript; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "Service-Worker-Allowed": "/",
  };
  if (pwaKilled()) return new Response(KILL_WORKER, { headers });
  const source = await readFile(join(process.cwd(), "lib/pwa/app-worker.js"), "utf8");
  return new Response(source.replaceAll("__TGA_BUILD_REVISION__", REVISION), { headers });
}
