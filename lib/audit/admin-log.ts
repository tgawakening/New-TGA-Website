import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { StaffActor } from "@/lib/auth/admin-actor";

/**
 * The admin activity log: one append-only ModerationAuditLog row per
 * state-changing admin action, recording who (id, email, role), what (action),
 * on what (target type and id), when, and optional details. Extends the
 * existing moderation / sponsor audit table; nothing updates or deletes rows.
 *
 * Inside a transaction (tx given) the row is written in that transaction, so
 * the change and its record commit together or not at all. Without one, the
 * row is written right after the change has committed; a failure to write it
 * is logged and never turns a completed action into an error.
 */

export type AdminActionEntry = {
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  /** Overrides the default "<ROLE> <email>" label (Majlis keeps the member's name). */
  actorLabel?: string;
};

/** The actorRole / actorEmail columns arrive with migration
 * 202612080001_admin_role_audit. Until it is applied, rows are still written,
 * with the role and email carried in actorLabel, so the code can ship first. */
let columnsReady: boolean | null = null;
let checkedAt = 0;
async function auditColumnsReady() {
  if (columnsReady || (columnsReady === false && Date.now() - checkedAt < 60_000)) return columnsReady;
  try {
    await prisma.moderationAuditLog.findFirst({ select: { actorRole: true, actorEmail: true } });
    columnsReady = true;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2022" || error.code === "P2021"))) throw error;
    columnsReady = false;
  }
  checkedAt = Date.now();
  return columnsReady;
}

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

async function rowFor(actor: StaffActor, entry: AdminActionEntry) {
  const label = entry.actorLabel ?? (actor.email ? `${actor.role} ${actor.email}` : `${actor.role} ${actor.label}`);
  const base = {
    actorPrincipalId: clip(actor.id, 191),
    actorLabel: clip(label, 191),
    action: clip(entry.action, 48),
    subjectType: clip(entry.targetType, 32),
    subjectId: clip(entry.targetId || "-", 191),
    detail: entry.details ? clip(JSON.stringify(entry.details), 4000) : null,
  };
  return (await auditColumnsReady())
    ? { ...base, actorEmail: actor.email ? clip(actor.email, 320) : null, actorRole: actor.role }
    : base;
}

export async function recordAdminAction(actor: StaffActor, entry: AdminActionEntry, tx?: Prisma.TransactionClient) {
  if (tx) {
    await tx.moderationAuditLog.create({ data: await rowFor(actor, entry) });
    return;
  }
  try {
    await prisma.moderationAuditLog.create({ data: await rowFor(actor, entry) });
  } catch (error) {
    console.error("[admin-audit] could not record", entry.action, error instanceof Error ? error.name : "error");
  }
}

/** A user changed their own sign-in email: old -> new, in the same log and the
 * same transaction as the change. Recorded under the user's own role. */
export async function recordOwnEmailChange(
  tx: Prisma.TransactionClient,
  user: { id: string; role: string; email: string },
  newEmail: string,
) {
  // createMany: a plain insert, with no read-back of columns that may not exist yet.
  await tx.moderationAuditLog.createMany({
    data: [{
      actorPrincipalId: user.id,
      actorLabel: clip(`${user.role} ${user.email}`, 191),
      action: "ACCOUNT_EMAIL_CHANGED",
      subjectType: "user",
      subjectId: user.id,
      detail: JSON.stringify({ from: user.email, to: newEmail }),
      ...((await auditColumnsReady()) ? { actorEmail: clip(user.email, 320), actorRole: user.role } : {}),
    }],
  });
}

/** A user asked to change their own sign-in email (confirmed later from the
 * new address, recorded then by recordOwnEmailChange). Same log as above. */
export async function recordOwnEmailChangeRequest(
  tx: Prisma.TransactionClient,
  user: { id: string; role: string; email: string },
  newEmail: string,
) {
  await tx.moderationAuditLog.createMany({
    data: [{
      actorPrincipalId: user.id,
      actorLabel: clip(`${user.role} ${user.email}`, 191),
      action: "ACCOUNT_EMAIL_CHANGE_REQUESTED",
      subjectType: "user",
      subjectId: user.id,
      detail: JSON.stringify({ from: user.email, to: newEmail }),
      ...((await auditColumnsReady()) ? { actorEmail: clip(user.email, 320), actorRole: user.role } : {}),
    }],
  });
}

/* ---------- Reading the log (Activity page) ---------- */

export const ACTIVITY_ROLES = ["SUPER_ADMIN", "ADMIN", "REVIEW_LEAD", "MANAGER", "COMMUNITY_LEAD", "LEGACY"] as const;
export type ActivityRoleFilter = (typeof ACTIVITY_ROLES)[number];

export type ActivityFilters = {
  actor?: string;
  role?: ActivityRoleFilter;
  action?: string;
  from?: Date;
  to?: Date;
  page?: number;
};

export const ACTIVITY_PAGE_SIZE = 50;

export async function listAdminActivity(filters: ActivityFilters) {
  const ready = await auditColumnsReady();
  const where: Prisma.ModerationAuditLogWhereInput = {};
  const and: Prisma.ModerationAuditLogWhereInput[] = [];
  if (filters.actor) {
    const needle = filters.actor.trim();
    and.push({
      OR: [
        { actorLabel: { contains: needle } },
        { actorPrincipalId: needle },
        ...(ready ? [{ actorEmail: { contains: needle } }] : []),
      ],
    });
  }
  if (filters.role && ready) and.push({ actorRole: filters.role === "LEGACY" ? null : filters.role });
  else if (filters.role && filters.role !== "LEGACY") and.push({ actorLabel: { startsWith: `${filters.role} ` } });
  if (filters.action) and.push({ action: filters.action });
  if (filters.from || filters.to) and.push({ createdAt: { ...(filters.from ? { gte: filters.from } : {}), ...(filters.to ? { lt: filters.to } : {}) } });
  if (and.length) where.AND = and;
  const page = Math.max(1, Math.min(10_000, filters.page || 1));
  const [total, rows, actions] = await Promise.all([
    prisma.moderationAuditLog.count({ where }),
    prisma.moderationAuditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * ACTIVITY_PAGE_SIZE,
      take: ACTIVITY_PAGE_SIZE,
      // Name the columns: before the migration, selecting all would fail.
      select: { id: true, createdAt: true, actorPrincipalId: true, actorLabel: true, action: true, subjectType: true, subjectId: true, detail: true, ...(ready ? { actorRole: true, actorEmail: true } : {}) },
    }),
    prisma.moderationAuditLog.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } }),
  ]);
  return {
    page,
    total,
    pages: Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE)),
    actions: actions.map((row) => row.action),
    rows: rows.map((row) => {
      const extra = row as typeof row & { actorRole?: string | null; actorEmail?: string | null };
      return {
        id: row.id,
        at: row.createdAt.toISOString(),
        actorId: row.actorPrincipalId,
        actorLabel: row.actorLabel,
        actorEmail: extra.actorEmail ?? null,
        actorRole: extra.actorRole ?? null,
        action: row.action,
        targetType: row.subjectType,
        targetId: row.subjectId,
        details: row.detail,
      };
    }),
  };
}
