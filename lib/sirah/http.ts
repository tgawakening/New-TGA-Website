import { SirahDiscountError } from "./manual-discount";
import "server-only";
import { sirahOriginAllowed } from "@/lib/sirah/origin";
import { currentSirahResumeGrant } from "@/lib/sirah/resume";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { envSuperAdminActor, resolveAdminActor, type FullAdminActor, type StaffActor } from "@/lib/auth/admin-actor";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { SirahError } from "@/services/sirah-registration.service";
export function sirahResponseError(error: unknown) {
  return NextResponse.json(
    {
      error:
        error instanceof SirahError || error instanceof SirahDiscountError
          ? error.message
          : "The request could not be completed. Please try again or contact support.",
    },
    {
      status: error instanceof SirahError ? error.status : error instanceof SirahDiscountError ? 400 : 503,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
export function checkSirahOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!sirahOriginAllowed(origin, request.url, process.env.NEXT_PUBLIC_APP_URL))
    throw new SirahError("This request must come from the TGA website.", 403);
  return (
    origin || new URL(process.env.NEXT_PUBLIC_APP_URL || request.url).origin
  );
}
export async function sirahUser(orderId?: string) {
  const user = await getCurrentUser();
  if (user?.status === "ACTIVE") return user;
  if (orderId) {
    const grant = await currentSirahResumeGrant();
    if (grant?.orderId === orderId) return grant.order.user;
  }
  throw new SirahError(
    "Please sign in to continue.",
    401,
  );
}
/**
 * Gate for exclude / un-exclude (mark as test), and the other Super Admin +
 * Manager writes. Full admins (env Super Admin or delegated Admin) and
 * Managers (SIRAH_REVIEWER) only; Community Leads and everyone else get 403.
 * Returns the acting staff member (role, id, email, and the audit label).
 */
export async function sirahExclusionStaff(request: Request): Promise<StaffActor> {
  const access = await getSirahWorkspaceAccess(request);
  if (access && (access.role === "SUPER_ADMIN" || access.role === "MANAGER")) return access.actor;
  throw new SirahError(
    "Only the super admin or a manager can exclude test records.",
    403,
  );
}
/**
 * Gate for the student-record actions kept from Managers and Community Leads:
 * enrolment actions, the ledger (fee, plan, payments), balance links, receipt
 * and agreement uploads, bulk selection, archive and group status. Full admins
 * (env Super Admin or delegated Admin) only.
 */
export async function sirahFullStudentStaff(request: Request): Promise<StaffActor> {
  const access = await getSirahWorkspaceAccess(request);
  if (access?.fullStudentAccess) return access.actor;
  throw new SirahError("Only the Super Admin or an Admin can do this.", 403);
}
/** Gate for sending a student their payment link: the Super Admin, Admins and
 * Managers. Community Leads and everyone else get 403. */
export async function sirahPaymentLinkStaff(request: Request): Promise<StaffActor> {
  const access = await getSirahWorkspaceAccess(request);
  if (access?.canSendPaymentLink) return access.actor;
  throw new SirahError("Only the Super Admin, an Admin or a Manager can send a payment link.", 403);
}
/** As sirahExclusionStaff, returning only the per-order audit label. */
export async function sirahExclusionActor(request: Request) {
  return (await sirahExclusionStaff(request)).label;
}
/** Full admin: the env Super Admin or a delegated Admin (ADMIN_FULL grant). */
export async function sirahFullAdmin(request: Request): Promise<FullAdminActor> {
  const actor = await resolveAdminActor(request);
  if (!actor) throw new SirahError("Authorised admin access is required.", 401);
  return actor;
}
/** As sirahFullAdmin, returning only the per-order audit label
 * ("admin:<email>" / "admin-api:<hash>" for the Super Admin, unchanged). */
export async function sirahAdmin(request: Request) {
  return (await sirahFullAdmin(request)).label;
}
/** The env Super Admin only. Kept for: granting/removing the Admin role,
 * refunds, and permanent deletion. A delegated Admin is refused here. */
export async function sirahSuperAdmin(request: Request, refusal = "Only the Super Admin can do this.") {
  const actor = await envSuperAdminActor(request);
  if (actor) return actor;
  if (await resolveAdminActor(request)) throw new SirahError(refusal, 403);
  throw new SirahError("Authorised admin access is required.", 401);
}
export async function sirahReadAccess(request: Request) {
  const access = await getSirahWorkspaceAccess(request);
  if (!access) throw new SirahError("Sīrah workspace access is required.", 401);
  return access;
}
export const privateJson = (value: unknown) =>
  NextResponse.json(value, {
    headers: { "Cache-Control": "private, no-store" },
  });
