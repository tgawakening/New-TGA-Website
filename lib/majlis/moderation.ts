import "server-only";
import { hasActiveAdminGrant } from "@/lib/auth/admin-actor";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { audit, authorizeConversation, loadConversation, MajlisError, type MajlisActor } from "./access";
import { displayNames } from "./profiles";
import { mayModerate } from "./rules";
import { ReportReason, ReportStatus, REPORT_REASON_LABEL, type ReportReason as Reason } from "./types";

/* Part C: ordinary adult moderation. Any member may report a message they can
 * see. Staff (Super Admin, Manager, Community Lead) work the queue: dismiss,
 * remove the message, mute the author (no posting for a while) or ban them
 * from the Majlis. Every decision writes a ModerationAction and an entry in
 * the append-only ModerationAuditLog. Bans and mutes apply to the Majlis only,
 * never to the person's account, classes or payments. */

export async function reportMessage(actor: MajlisActor, messageId: string, input: { reason: unknown; note?: unknown }) {
  const reason = ReportReason.safeParse(input.reason);
  if (!reason.success) throw new MajlisError("Choose a reason for the report.");
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) : "";
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(messageId)) throw new MajlisError("That message could not be found.", 404);
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { id: true, conversationId: true, senderPrincipalId: true } });
  if (!message || !(await authorizeConversation(actor, message.conversationId))) throw new MajlisError("That message could not be found.", 404);
  if (message.senderPrincipalId === actor.principalId) throw new MajlisError("You can't report your own message.");
  await prisma.contentReport
    .create({ data: { messageId, conversationId: message.conversationId, reporterPrincipalId: actor.principalId, subjectPrincipalId: message.senderPrincipalId, reason: reason.data, note: note || null } })
    .catch(() => {
      // Reported already by this member: nothing more to do.
    });
}

export type QueueReport = {
  id: string;
  status: ReportStatus;
  reason: Reason;
  reasonLabel: string;
  note: string | null;
  reporter: string;
  createdAt: string;
  /** Other open reports on the same message. */
  alsoReported: number;
  message: { id: string; body: string; state: "ok" | "deleted" | "removed"; createdAt: string; conversationId: string; conversationTitle: string; editedAt: string | null };
  author: { principalId: string; userId: string | null; name: string; sanction: string | null; priorActions: number };
  resolution: { by: string; at: string; action: string | null } | null;
};

export type QueueData = { open: QueueReport[]; recent: QueueReport[]; counts: { open: number; actioned: number; dismissed: number } };

export async function moderationQueue(actor: MajlisActor, now = new Date()): Promise<QueueData> {
  if (!mayModerate(actor)) throw new MajlisError("Not available.", 404);
  const [open, recent, counts] = await Promise.all([
    prisma.contentReport.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.contentReport.findMany({ where: { status: { in: ["DISMISSED", "ACTIONED"] } }, orderBy: { resolvedAt: "desc" }, take: 30 }),
    prisma.contentReport.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const reports = [...open, ...recent];
  const messageIds = [...new Set(reports.map((r) => r.messageId))];
  const [messages, principals, actions, openPerMessage] = await Promise.all([
    prisma.message.findMany({ where: { id: { in: messageIds } }, select: { id: true, body: true, deletedAt: true, removedAt: true, createdAt: true, editedAt: true, conversationId: true } }),
    prisma.messagingPrincipal.findMany({ where: { id: { in: [...new Set(reports.flatMap((r) => [r.reporterPrincipalId, r.subjectPrincipalId, r.resolvedByPrincipalId ?? ""]))] } }, select: { id: true, userId: true } }),
    prisma.moderationAction.findMany({ where: { OR: [{ reportId: { in: reports.map((r) => r.id) } }, { targetPrincipalId: { in: [...new Set(reports.map((r) => r.subjectPrincipalId))] } }] }, orderBy: { createdAt: "desc" } }),
    prisma.contentReport.groupBy({ by: ["messageId"], where: { status: "OPEN", messageId: { in: messageIds } }, _count: { _all: true } }),
  ]);
  const conversations = await prisma.conversation.findMany({ where: { id: { in: [...new Set(messages.map((m) => m.conversationId))] } }, select: { id: true, title: true, kind: true } });
  const names = await displayNames(principals.flatMap((p) => (p.userId ? [p.userId] : [])));
  const userOf = new Map(principals.map((p) => [p.id, p.userId]));
  const nameOf = (principalId: string | null) => {
    if (!principalId) return "Unknown";
    const userId = userOf.get(principalId);
    return userId ? (names.get(userId) ?? "A member") : "The Global Awakening team";
  };
  const messageBy = new Map(messages.map((m) => [m.id, m]));
  const conversationBy = new Map(conversations.map((c) => [c.id, c]));
  const openBy = new Map(openPerMessage.map((o) => [o.messageId, o._count._all]));

  const sanctionOf = (principalId: string) => {
    const active = actions.find((a) => a.targetPrincipalId === principalId && (a.action === "BAN_USER" || a.action === "MUTE_USER") && !a.liftedAt && (!a.expiresAt || a.expiresAt > now));
    if (!active) return null;
    if (active.action === "BAN_USER") return "Banned from the Majlis";
    return active.expiresAt ? `Muted until ${active.expiresAt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}` : "Muted";
  };

  const view = (r: (typeof reports)[number]): QueueReport | null => {
    const m = messageBy.get(r.messageId);
    const status = ReportStatus.safeParse(r.status);
    const reason = ReportReason.safeParse(r.reason);
    if (!m || !status.success || !reason.success) return null;
    const c = conversationBy.get(m.conversationId);
    const decided = actions.find((a) => a.reportId === r.id);
    return {
      id: r.id,
      status: status.data,
      reason: reason.data,
      reasonLabel: REPORT_REASON_LABEL[reason.data],
      note: r.note,
      reporter: nameOf(r.reporterPrincipalId),
      createdAt: r.createdAt.toISOString(),
      alsoReported: Math.max(0, (openBy.get(r.messageId) ?? 0) - (status.data === "OPEN" ? 1 : 0)),
      // Moderators always see the text, including deleted or removed messages.
      message: { id: m.id, body: m.body, state: m.removedAt ? "removed" : m.deletedAt ? "deleted" : "ok", createdAt: m.createdAt.toISOString(), conversationId: m.conversationId, conversationTitle: c?.kind === "dm" ? "Direct message" : (c?.title ?? "Space"), editedAt: m.editedAt?.toISOString() ?? null },
      author: {
        principalId: r.subjectPrincipalId,
        userId: userOf.get(r.subjectPrincipalId) ?? null,
        name: nameOf(r.subjectPrincipalId),
        sanction: sanctionOf(r.subjectPrincipalId),
        priorActions: actions.filter((a) => a.targetPrincipalId === r.subjectPrincipalId && a.action !== "DISMISS" && a.action !== "LIFT").length,
      },
      resolution: r.resolvedAt ? { by: nameOf(r.resolvedByPrincipalId), at: r.resolvedAt.toISOString(), action: decided?.action ?? null } : null,
    };
  };
  const count = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  return {
    open: open.map(view).filter((r): r is QueueReport => Boolean(r)),
    recent: recent.map(view).filter((r): r is QueueReport => Boolean(r)),
    counts: { open: count("OPEN"), actioned: count("ACTIONED"), dismissed: count("DISMISSED") },
  };
}

export const ModerationInput = z.object({
  reportId: z.string().regex(/^[A-Za-z0-9_-]{1,191}$/),
  action: z.enum(["DISMISS", "REMOVE_MESSAGE", "MUTE_USER", "BAN_USER"]),
  /** Mute length in hours (MUTE_USER only). */
  hours: z.coerce.number().int().min(1).max(24 * 90).optional(),
  reason: z.string().trim().max(500).optional(),
});

/** Resolve one report. REMOVE, MUTE and BAN also close every other open report on the message. */
export async function moderate(actor: MajlisActor, input: unknown, now = new Date()) {
  if (!mayModerate(actor)) throw new MajlisError("Not available.", 404);
  const parsed = ModerationInput.safeParse(input);
  if (!parsed.success) throw new MajlisError("Choose an action.");
  const { reportId, action, hours, reason } = parsed.data;
  const report = await prisma.contentReport.findUnique({ where: { id: reportId } });
  if (!report) throw new MajlisError("That report could not be found.", 404);
  if (report.status !== "OPEN") throw new MajlisError("That report has already been handled.", 409);
  const me = { principalId: actor.principalId, label: actor.name, email: actor.email, role: actor.actorRole };

  if (action === "MUTE_USER" || action === "BAN_USER") {
    // Staff cannot be muted or banned through the queue.
    const target = await prisma.messagingPrincipal.findUnique({ where: { id: report.subjectPrincipalId }, select: { userId: true } });
    const user = target?.userId ? await prisma.user.findUnique({ where: { id: target.userId }, select: { role: true } }) : null;
    // A delegated Admin (active ADMIN_FULL grant) is team too.
    if (!target?.userId || user?.role === "SIRAH_REVIEWER" || user?.role === "SIRAH_VIEWER" || (await hasActiveAdminGrant(target.userId))) throw new MajlisError("Team members can't be muted or banned here.");
  }

  await prisma.$transaction(async (tx) => {
    const expiresAt = action === "MUTE_USER" ? new Date(now.getTime() + (hours ?? 24) * 3600_000) : null;
    await tx.moderationAction.create({
      data: { action, reportId, messageId: report.messageId, targetPrincipalId: action === "DISMISS" ? null : report.subjectPrincipalId, actorPrincipalId: actor.principalId, reason: reason || null, expiresAt },
    });
    if (action === "REMOVE_MESSAGE" || action === "BAN_USER") {
      await tx.message.updateMany({ where: { id: report.messageId, removedAt: null }, data: { removedAt: now, removedByPrincipalId: actor.principalId, pinnedAt: null } });
    }
    const status = action === "DISMISS" ? "DISMISSED" : "ACTIONED";
    await tx.contentReport.updateMany({
      where: action === "DISMISS" ? { id: reportId } : { messageId: report.messageId, status: "OPEN" },
      data: { status, resolvedAt: now, resolvedByPrincipalId: actor.principalId },
    });
  });
  await audit(me, `REPORT_${action}`, "message", report.messageId, { reportId, reason: reason || null, hours: action === "MUTE_USER" ? (hours ?? 24) : undefined, subject: report.subjectPrincipalId });
}

/** Lift a member's mute or ban early. */
export async function liftSanctions(actor: MajlisActor, principalId: string, now = new Date()) {
  if (!mayModerate(actor)) throw new MajlisError("Not available.", 404);
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(principalId)) throw new MajlisError("That member could not be found.", 404);
  const lifted = await prisma.moderationAction.updateMany({ where: { targetPrincipalId: principalId, action: { in: ["MUTE_USER", "BAN_USER"] }, liftedAt: null }, data: { liftedAt: now } });
  if (!lifted.count) return;
  await prisma.moderationAction.create({ data: { action: "LIFT", targetPrincipalId: principalId, actorPrincipalId: actor.principalId } });
  await audit({ principalId: actor.principalId, label: actor.name, email: actor.email, role: actor.actorRole }, "SANCTIONS_LIFTED", "principal", principalId, { count: lifted.count });
}

/** A moderator removes a message directly (outside a report), e.g. from a space. */
export async function removeMessage(actor: MajlisActor, messageId: string, now = new Date()) {
  if (!mayModerate(actor)) throw new MajlisError("Only the team can remove messages.", 403);
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { id: true, conversationId: true, senderPrincipalId: true } });
  if (!message || !(await loadConversation(message.conversationId))) throw new MajlisError("That message could not be found.", 404);
  await prisma.$transaction([
    prisma.message.updateMany({ where: { id: messageId, removedAt: null }, data: { removedAt: now, removedByPrincipalId: actor.principalId, pinnedAt: null } }),
    prisma.moderationAction.create({ data: { action: "REMOVE_MESSAGE", messageId, targetPrincipalId: message.senderPrincipalId, actorPrincipalId: actor.principalId } }),
    prisma.contentReport.updateMany({ where: { messageId, status: "OPEN" }, data: { status: "ACTIONED", resolvedAt: now, resolvedByPrincipalId: actor.principalId } }),
  ]);
  await audit({ principalId: actor.principalId, label: actor.name, email: actor.email, role: actor.actorRole }, "MESSAGE_REMOVED", "message", messageId, { subject: message.senderPrincipalId });
}

export async function recentAudit(actor: MajlisActor, take = 40) {
  if (!mayModerate(actor)) throw new MajlisError("Not available.", 404);
  // The table also holds the admin activity log (lib/audit/admin-log.ts):
  // show only the moderation and sponsor rows this page always showed.
  const rows = await prisma.moderationAuditLog.findMany({
    where: { OR: [{ action: { startsWith: "REPORT_" } }, { action: { startsWith: "SPONSOR_" } }, { action: { in: ["SANCTIONS_LIFTED", "MESSAGE_REMOVED", "GROUP_CREATED", "SLOW_MODE"] } }] },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, actorLabel: true, action: true, subjectType: true, createdAt: true },
  });
  return rows.map((r) => ({ id: r.id, actor: r.actorLabel, action: r.action, subjectType: r.subjectType, createdAt: r.createdAt.toISOString() }));
}
