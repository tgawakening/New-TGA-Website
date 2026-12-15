import { createHash, timingSafeEqual } from "node:crypto";
import { checkSirahOrigin, privateJson, sirahResponseError } from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahError } from "@/services/sirah-registration.service";
import { syncRegisterSheet } from "@/services/sirah-register-sync.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sirah/admin/register-sync
 * Pushes the Sīrah fee-status columns (A..O) to the management register
 * sheet; never touches the managers' columns (P..U). Returns
 * { updated, appended, flagged }.
 *
 * Auth: a staff session that can manage enrolments (full admin or manager),
 * or, for the scheduled daily run, header "x-sync-secret:
 * <SIRAH_REGISTER_SYNC_SECRET>".
 */

/** Constant-time comparison (hashed to equal lengths). */
function secretMatches(request: Request) {
  const secret = process.env.SIRAH_REGISTER_SYNC_SECRET?.trim();
  const given = request.headers.get("x-sync-secret")?.trim();
  if (!secret || !given) return false;
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(given), digest(secret));
}

export async function POST(request: Request) {
  try {
    if (!secretMatches(request)) {
      checkSirahOrigin(request);
      const access = await getSirahWorkspaceAccess(request);
      if (!access?.canManageEnrolments)
        throw new SirahError("You are not authorised to sync the register sheet.", 401);
    }
    return privateJson(await syncRegisterSheet());
  } catch (error) {
    if (!(error instanceof SirahError))
      console.error("[sirah-register-sync] route failed", error instanceof Error ? error.message : error);
    return sirahResponseError(error);
  }
}
