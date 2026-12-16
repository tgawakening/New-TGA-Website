import { pwaKilled } from "@/lib/pwa/kill";

/* The service-worker kill sentinel (see lib/pwa/kill.ts). Read by the running
 * worker; {"disabled":true} makes it clear its caches and unregister. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ disabled: pwaKilled() }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
