import "server-only";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ADMIN_FULL_GRANT, hasActiveAdminGrant, type FullAdminActor, type StaffActor } from "@/lib/auth/admin-actor";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { isProtectedSuperAdminEmail } from "@/lib/sirah/team-guard";

/*
 * The delegated Admin role: an active RoleGrant row with role ADMIN_FULL.
 * Never User.role (its leftover `ADMIN` enum value grants nothing).
 *
 * Only the env Super Admin grants or removes it; every function re-checks
 * that here, server-side, whatever the UI shows. An Admin can never grant or
 * remove Admin (their own included), and the protected Super Admin email can
 * never hold the grant. Every change is in the admin activity log, written in
 * the same transaction as the change.
 */

export class AdminGrantError extends Error {}

function requireSuperAdmin(actor: FullAdminActor) {
  if (actor.role !== "SUPER_ADMIN") throw new AdminGrantError("Only the Super Admin can grant or remove the Admin role.");
}

export type AdminGrantRow = { userId: string; email: string; fullName: string; status: string; grantedAt: string; grantedBy: string };

/** Accounts holding the Admin role now, newest grant first. */
export async function listAdminGrants(): Promise<AdminGrantRow[]> {
  const grants = await prisma.roleGrant.findMany({
    where: { role: ADMIN_FULL_GRANT, revokedAt: null },
    orderBy: { grantedAt: "desc" },
    select: { userId: true, grantedAt: true, grantedBy: true },
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(grants.map((g) => g.userId))] } },
    select: { id: true, email: true, fullName: true, status: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  const seen = new Set<string>();
  return grants.flatMap((grant) => {
    const user = byId.get(grant.userId);
    if (!user || seen.has(user.id)) return [];
    seen.add(user.id);
    return [{ userId: user.id, email: user.email, fullName: user.fullName, status: user.status, grantedAt: grant.grantedAt.toISOString(), grantedBy: grant.grantedBy }];
  });
}

/** Grant Admin to an existing, ACTIVE account. No account is ever created. */
export async function grantAdminRole(email: string, actor: FullAdminActor) {
  requireSuperAdmin(actor);
  const normalized = email.trim().toLowerCase();
  if (isProtectedSuperAdminEmail(normalized)) throw new AdminGrantError("The Super Admin email cannot hold the Admin role.");
  const user = await prisma.user.findUnique({ where: { email: normalized }, select: { id: true, email: true, status: true } });
  if (!user) throw new AdminGrantError("No account uses this email. Ask them to sign in once first, then grant Admin.");
  if (user.status !== "ACTIVE") throw new AdminGrantError("This account is suspended. Only an active account can be made Admin.");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.roleGrant.findFirst({ where: { userId: user.id, role: ADMIN_FULL_GRANT, revokedAt: null }, select: { id: true } });
    if (existing) return { granted: true, changed: false, email: user.email };
    await tx.roleGrant.create({ data: { userId: user.id, role: ADMIN_FULL_GRANT, grantedBy: actor.id } });
    await recordAdminAction(actor, { action: "ADMIN_ROLE_GRANTED", targetType: "user", targetId: user.id, details: { email: user.email } }, tx);
    return { granted: true, changed: true, email: user.email };
  });
}

/** Remove Admin. Applies at once: the grant is read on every request. */
export async function revokeAdminRole(userId: string, actor: FullAdminActor) {
  requireSuperAdmin(actor);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) throw new AdminGrantError("Account not found.");
  return prisma.$transaction(async (tx) => {
    const result = await tx.roleGrant.updateMany({
      where: { userId: user.id, role: ADMIN_FULL_GRANT, revokedAt: null },
      data: { revokedAt: new Date(), revokedBy: actor.id },
    });
    if (!result.count) throw new AdminGrantError("This account does not hold the Admin role.");
    await recordAdminAction(actor, { action: "ADMIN_ROLE_REVOKED", targetType: "user", targetId: user.id, details: { email: user.email } }, tx);
    return { revoked: true, email: user.email };
  });
}

/**
 * Extra rule for Manager / Community Lead changes made by a delegated Admin:
 * never on their own account, an account holding Admin, or the Super Admin
 * email. (So an Admin cannot elevate, reset, suspend or remove an Admin.)
 * Returns a refusal message, or null when the change may go ahead.
 */
export async function adminTeamTargetRefusal(actor: StaffActor, target: { id?: string | null; email: string }) {
  if (actor.role !== "ADMIN") return null;
  if (isProtectedSuperAdminEmail(target.email)) return "The Super Admin account cannot be changed here.";
  const email = target.email.trim().toLowerCase();
  const id = target.id ?? (await prisma.user.findUnique({ where: { email }, select: { id: true } }))?.id ?? null;
  if ((id && id === actor.userId) || (actor.email && actor.email.trim().toLowerCase() === email))
    return "You cannot change your own access.";
  if (id && (await hasActiveAdminGrant(id))) return "This account holds the Admin role. Only the Super Admin can change it.";
  return null;
}

/** Admin-panel sign-in for a delegated Admin: their OWN account and password,
 * ACTIVE, holding an active grant. Gives an ordinary user session, never the
 * env Super Admin cookie. Null on any mismatch. */
export async function authenticateDelegatedAdmin(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, status: true, passwordHash: true } });
  if (!user || user.status !== "ACTIVE" || !(await hasActiveAdminGrant(user.id))) return null;
  return (await bcrypt.compare(password, user.passwordHash)) ? { id: user.id } : null;
}
