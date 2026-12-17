import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decimalToMinor } from "@/lib/sirah/catalog";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { outstandingAdvances, parseSharePercent } from "@/lib/lms/teacher-earnings";
import { serializable } from "./sirah-confirmation.service";

export class TeacherRevenueError extends Error {}

/**
 * Read-only rollout check: false until the teacher-advances migration
 * (ZoomHost.revenueSharePercent, TeacherAdvance) is applied, so pages keep
 * working with the default share and no advances. Never creates anything.
 */
export async function teacherRevenueSchemaAvailable() {
  try {
    await Promise.all([
      prisma.teacherAdvance.findFirst({ select: { id: true } }),
      prisma.zoomHost.findFirst({ select: { revenueSharePercent: true } }),
    ]);
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return false;
    throw error;
  }
}

const MAX_MINOR = 2147483647; // INTEGER column

/** Set (or clear, with an empty value) a host's agreed share. Audited with the before and after values. */
export async function setHostSharePercent(hostId: string, input: string, actor: string) {
  const parsed = parseSharePercent(input);
  if (!parsed.ok) throw new TeacherRevenueError(parsed.error);
  return prisma.$transaction(async tx => {
    const host = await tx.zoomHost.findFirst({ where: { id: hostId, active: true }, select: { id: true, email: true, revenueSharePercent: true } });
    if (!host) throw new TeacherRevenueError("That active host no longer exists.");
    const before = host.revenueSharePercent == null ? "DEFAULT" : Number(host.revenueSharePercent.toString()).toFixed(2);
    const after = parsed.value ?? "DEFAULT";
    if (before === after) return { changed: false, value: parsed.value };
    await tx.zoomHost.update({ where: { id: host.id }, data: { revenueSharePercent: parsed.value } });
    await tx.sirahAccessAudit.create({ data: { actor, action: parsed.value === null ? "REVENUE_SHARE_CLEARED" : "REVENUE_SHARE_SET", targetEmail: host.email, fromStatus: before, toStatus: after } });
    return { changed: true, value: parsed.value };
  });
}

/**
 * Every Sīrah cohort with the host it is assigned to for revenue
 * (SirahCohort.revenueHostId), newest batch first. Null before the
 * cohort-revenue migration is applied, so the admin page hides the control.
 */
export async function cohortRevenueAssignments() {
  try {
    return await prisma.sirahCohort.findMany({ select: { batchCode: true, revenueHostId: true }, orderBy: { batchCode: "desc" } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return null;
    throw error;
  }
}

/**
 * Assign a cohort's revenue to a teacher (an active Zoom host), or clear it
 * with an empty hostId. The teacher's earnings then include that cohort,
 * whether or not it has live sessions. Audited with the before and after host.
 */
export async function setCohortRevenueHost(batchCode: string, hostId: string, actor: string) {
  const code = batchCode.trim();
  const next = hostId.trim() || null;
  if (!code) throw new TeacherRevenueError("Choose a cohort.");
  return prisma.$transaction(async tx => {
    const cohort = await tx.sirahCohort.findUnique({ where: { batchCode: code }, select: { batchCode: true, revenueHostId: true } });
    if (!cohort) throw new TeacherRevenueError("That cohort no longer exists.");
    const current = typeof cohort.revenueHostId === "string" && cohort.revenueHostId ? cohort.revenueHostId : null;
    if (current === next) return { changed: false as const, batchCode: code, from: null, to: null };
    const ids = [current, next].filter((id): id is string => Boolean(id));
    const hosts = ids.length ? await tx.zoomHost.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, active: true } }) : [];
    const to = next ? hosts.find(host => host.id === next) ?? null : null;
    if (next && (!to || !to.active)) throw new TeacherRevenueError("That active host no longer exists.");
    const from = current ? hosts.find(host => host.id === current) ?? { id: current, email: "", active: false } : null;
    await tx.sirahCohort.update({ where: { batchCode: code }, data: { revenueHostId: next } });
    const audited = to ?? from;
    if (audited?.email) {
      await tx.sirahAccessAudit.create({ data: {
        actor, action: to ? "REVENUE_COHORT_ASSIGNED" : "REVENUE_COHORT_UNASSIGNED", targetEmail: audited.email,
        fromStatus: from ? "ASSIGNED" : "NONE", toStatus: code.slice(0, 32),
      } });
    }
    return { changed: true as const, batchCode: code, from: from ? { id: from.id, email: from.email } : null, to: to ? { id: to.id, email: to.email } : null };
  });
}

export type AdvanceInput = { kind: "ADVANCE" | "REDUCTION"; amount: string; currency: string; reason: string; date: string };

/**
 * Append one ledger row: an advance given (+) or an advance reduced or
 * recovered (−). Rows are never edited or deleted; a mistake is corrected
 * with a further entry. A reduction cannot take the outstanding amount in
 * that currency below zero.
 */
export async function recordTeacherAdvance(hostId: string, input: AdvanceInput, actor: string) {
  const currency = input.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new TeacherRevenueError("Enter a three-letter currency code, for example GBP.");
  let minor: number;
  try { minor = decimalToMinor(input.amount.trim(), currency); } catch { throw new TeacherRevenueError("Enter a valid amount for this currency."); }
  if (minor <= 0 || minor > MAX_MINOR) throw new TeacherRevenueError("Enter an amount above zero within the supported limit.");
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) throw new TeacherRevenueError("Enter a reason (up to 500 characters).");
  const date = input.date.trim();
  const occurredOn = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(occurredOn.getTime()) || occurredOn.toISOString().slice(0, 10) !== date || date > pakistanCalendarDate(new Date()))
    throw new TeacherRevenueError("Choose a valid date that is not in the future.");
  if (input.kind !== "ADVANCE" && input.kind !== "REDUCTION") throw new TeacherRevenueError("Choose whether this records or reduces an advance.");
  return serializable(async tx => {
    const host = await tx.zoomHost.findFirst({ where: { id: hostId, active: true }, select: { id: true } });
    if (!host) throw new TeacherRevenueError("That active host no longer exists.");
    if (input.kind === "REDUCTION") {
      const entries = await tx.teacherAdvance.findMany({ where: { zoomHostId: host.id, currency }, select: { currency: true, amountMinor: true } });
      const outstanding = outstandingAdvances(entries)[0]?.amountMinor ?? 0;
      if (minor > outstanding) throw new TeacherRevenueError(outstanding > 0 ? "A reduction cannot be more than the outstanding advance in this currency." : "There is no outstanding advance in this currency to reduce.");
    }
    return tx.teacherAdvance.create({
      data: { zoomHostId: host.id, amountMinor: input.kind === "ADVANCE" ? minor : -minor, currency, reason, occurredOn, createdBy: actor },
      select: { id: true, amountMinor: true, currency: true },
    });
  });
}

/** Every entry, newest first, for the admin history and the teacher's own deductions. */
export async function teacherAdvanceHistory(hostIds: string[]) {
  if (!hostIds.length || !(await teacherRevenueSchemaAvailable())) return [];
  return prisma.teacherAdvance.findMany({
    where: { zoomHostId: { in: hostIds } },
    select: { id: true, zoomHostId: true, amountMinor: true, currency: true, reason: true, occurredOn: true, createdBy: true, createdAt: true },
    orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
  });
}
