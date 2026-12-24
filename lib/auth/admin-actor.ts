import "server-only";
import { cache } from "react";
import { createHash } from "node:crypto";
import type { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminAccess } from "./admin";
import { getCurrentAdmin } from "./admin-session";
import { getSessionIdentity } from "./session";

/**
 * Full-admin identity: the env Super Admin, or a delegated Admin.
 *
 * - SUPER_ADMIN: the environment login (ADMIN_DASHBOARD_EMAIL session cookie)
 *   or the ADMIN_API_TOKEN header. Not a database user. Supreme.
 * - ADMIN: a signed-in, ACTIVE user account holding an active RoleGrant with
 *   role ADMIN_FULL. Resolved ONLY from that grant, never from User.role: the
 *   leftover `ADMIN` value of the User.role enum grants nothing.
 *
 * An Admin always acts as their own account: they never receive the env
 * cookie or token, so they can never act as (impersonate) the Super Admin.
 */

/** RoleGrant.role value for a delegated Admin. Deliberately distinct from the
 * leftover User.role enum value `ADMIN`, so no enum account is ever mistaken
 * for a delegated Admin. */
export const ADMIN_FULL_GRANT = "ADMIN_FULL";

/** Actor id recorded for the env Super Admin (it has no user id). */
export const SUPER_ADMIN_ACTOR_ID = "env:super-admin";
const ADMIN_API_ACTOR_ID = "env:admin-api";

export type StaffActorRole = "SUPER_ADMIN" | "ADMIN" | "REVIEW_LEAD" | "MANAGER" | "COMMUNITY_LEAD";

/** Who performed an action, for authorisation and for the audit log. */
export type StaffActor = {
  role: StaffActorRole;
  /** User id, or SUPER_ADMIN_ACTOR_ID / "env:admin-api" for the env Super Admin. */
  id: string;
  email: string | null;
  userId: string | null;
  /** Actor string for the existing per-order audit (SirahAudit.actor etc.).
   * Super Admin keeps its historic "admin:<email>" / "admin-api:<hash>". */
  label: string;
};
export type FullAdminActor = StaffActor & { role: "SUPER_ADMIN" | "ADMIN" };

type Identity = NonNullable<Awaited<ReturnType<typeof getSessionIdentity>>>;

/** True when the user holds an active ADMIN_FULL grant. One indexed read. */
export const hasActiveAdminGrant = cache(async (userId: string) => {
  const grant = await prisma.roleGrant.findFirst({
    where: { userId, role: ADMIN_FULL_GRANT, revokedAt: null },
    select: { id: true },
  });
  return Boolean(grant);
});

/** The env Super Admin, if this request (or, without one, this browser's
 * cookies) carries the env admin session or the API token. */
export async function envSuperAdminActor(request?: Request): Promise<FullAdminActor | null> {
  if (request && requireAdminAccess(request) !== null) return null;
  const admin = await getCurrentAdmin();
  if (admin)
    return { role: "SUPER_ADMIN", id: SUPER_ADMIN_ACTOR_ID, email: admin.email, userId: null, label: `admin:${admin.email}` };
  if (!request) return null;
  // Valid ADMIN_API_TOKEN header without a browser session.
  const hash = createHash("sha256").update(request.headers.get("x-admin-token") || "").digest("hex").slice(0, 12);
  return { role: "SUPER_ADMIN", id: ADMIN_API_ACTOR_ID, email: null, userId: null, label: `admin-api:${hash}` };
}

/** A delegated Admin built from an already-resolved, ACTIVE identity. */
export async function delegatedAdminActor(identity: Identity | null): Promise<FullAdminActor | null> {
  if (!identity || identity.status !== "ACTIVE") return null;
  if (!(await hasActiveAdminGrant(identity.id))) return null;
  return { role: "ADMIN", id: identity.id, email: identity.email, userId: identity.id, label: `delegated-admin:${identity.email}` };
}

/** The full admin behind this request: the env Super Admin first, else a
 * delegated Admin. Null for everyone else (Managers included). */
export async function resolveAdminActor(request?: Request): Promise<FullAdminActor | null> {
  return (await envSuperAdminActor(request)) ?? (await delegatedAdminActor(await getSessionIdentity(request)));
}

/** Route guard: the full admin, or the same denial requireAdminAccess gives. */
export async function requireFullAdmin(request: Request): Promise<FullAdminActor | NextResponse> {
  const denied = requireAdminAccess(request);
  if (denied === null) return (await envSuperAdminActor(request))!;
  return (await delegatedAdminActor(await getSessionIdentity(request))) ?? denied;
}
