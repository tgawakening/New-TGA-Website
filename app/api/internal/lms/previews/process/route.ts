import { NextResponse, after } from "next/server";
import { checkCronOrAdminAuth } from "@/lib/lms/cron-auth";
import { sweepPreviews } from "@/lib/files/preview-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/internal/lms/previews/process
 * For the scheduled job: "Authorization: Bearer <CRON_SECRET>" (as the other
 * internal LMS endpoints) or the existing ADMIN_API_TOKEN as the bearer (the
 * GitHub Actions schedule, .github/workflows/preview-sweep.yml). Queues files that never had a
 * preview (the backfill for files uploaded before this feature) and processes
 * a small batch of PENDING ones whose lease is free or stale. Uploads already
 * convert straight away; this is the safety net. ?limit=1-20 (default 5),
 * ?wait=1 runs inline and returns the counts. Returns counts only.
 */
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const auth = checkCronOrAdminAuth(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  const url = new URL(request.url);
  const limit = Number(url.searchParams.get("limit")) || 5;
  try {
    if (url.searchParams.get("wait") === "1") return NextResponse.json(await sweepPreviews({ limit }), { headers });
    after(async () => {
      try {
        await sweepPreviews({ limit });
      } catch (error) {
        console.error("[file-preview] scheduled sweep failed", error instanceof Error ? error.name : "error");
      }
    });
    return NextResponse.json({ started: true, limit }, { status: 202, headers });
  } catch (error) {
    console.error("[file-preview] sweep failed", error instanceof Error ? error.name : "error");
    return NextResponse.json({ error: "Preview processing failed." }, { status: 500, headers });
  }
}
