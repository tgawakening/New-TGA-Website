import { NextResponse } from "next/server";
import { checkCronOrAdminAuth } from "@/lib/lms/cron-auth";
import { checkSirahOverview } from "@/services/sirah-integrity.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/internal/sirah/integrity
 * The daily run of `npm run sirah:overview-debug` (.github/workflows/
 * sirah-integrity.yml). READ ONLY. Auth: "Authorization: Bearer <CRON_SECRET>"
 * or the existing ADMIN_API_TOKEN.
 *
 * 200 { ok: true }, or 409 { ok: false, failed } when a check failed. The
 * caller's log is public (this repository is), so nothing about any student is
 * returned: the full report, with registration references and no names or
 * emails, goes to the server's own log.
 */
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const auth = checkCronOrAdminAuth(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  try {
    const { ok, failed, report } = await checkSirahOverview();
    if (ok) return NextResponse.json({ ok }, { headers });
    console.error(`[sirah-integrity] ${failed} check(s) failed\n${report}`);
    return NextResponse.json({ ok, failed }, { status: 409, headers });
  } catch (error) {
    console.error("[sirah-integrity] could not run", error instanceof Error ? error.name : "error");
    return NextResponse.json({ error: "The check could not run." }, { status: 500, headers });
  }
}
