import { NextResponse } from "next/server";
import { renewStudentSession } from "@/lib/auth/session";

/* Keeps a signed-in student signed in: the app calls this when it opens
 * (lib/pwa/client.ts). It only extends the caller's own, still-valid student
 * session (see renewStudentSession); it never creates one, and staff or Admin
 * sessions are left as they are. Never cached. */
export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  try {
    await renewStudentSession(response);
  } catch (error) {
    // Renewal is best effort: a failure leaves the session exactly as it was.
    console.error("[session/renew] failed", error);
  }
  return response;
}
