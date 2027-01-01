/**
 * In-memory stand-in for the shared Prisma client, for service and route tests
 * that must not touch any database. Call installFakePrisma() before importing
 * anything that loads lib/prisma (it reuses globalThis.prisma).
 *
 * Supports the subset of the Prisma API the Sīrah services use: equality,
 * in/not/lt/lte/gt/gte/contains filters, relation filters (course/user/order;
 * some/none/every on audits and payment events),
 * compound unique keys, include/select of relations, increment, DbNull,
 * upsert, interactive $transaction, findMany `distinct` and groupBy with
 * _count._all. `select` returns whole rows.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

export type Row = Record<string, unknown>;
export const tables = new Map<string, Row[]>();
export const table = (name: string) => {
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name)!;
};
const relationTable: Record<string, string> = {
  course: "course",
  user: "user",
  order: "sirahOrder",
  registration: "registration",
  zoomHost: "zoomHost",
  conversation: "conversation",
};
/** One-to-many relations a filter may use with some / none / every:
 * field -> [child table, foreign key on the child]. */
const toManyRelation: Record<string, [string, string]> = {
  audits: ["sirahAudit", "orderId"],
  events: ["sirahPaymentEvent", "orderId"],
};
const OPS = ["in", "notIn", "not", "lt", "lte", "gt", "gte", "contains", "equals"];
function matchValue(actual: unknown, expected: unknown): boolean {
  if (expected === null) return actual === null || actual === undefined;
  if (expected instanceof Date) return actual instanceof Date && actual.getTime() === expected.getTime();
  if (typeof expected === "object" && Object.keys(expected as object).some((k) => OPS.includes(k))) {
    const e = expected as Record<string, unknown>;
    if ("equals" in e && !matchValue(actual, e.equals)) return false;
    if ("in" in e && !(e.in as unknown[]).includes(actual)) return false;
    if ("notIn" in e && (e.notIn as unknown[]).includes(actual)) return false;
    if ("not" in e && matchValue(actual, e.not)) return false;
    if ("contains" in e && !String(actual ?? "").includes(String(e.contains))) return false;
    const n = (v: unknown) => (v instanceof Date ? v.getTime() : (v as number));
    if ("lt" in e && !(n(actual) < n(e.lt))) return false;
    if ("lte" in e && !(n(actual) <= n(e.lte))) return false;
    if ("gt" in e && !(n(actual) > n(e.gt))) return false;
    if ("gte" in e && !(n(actual) >= n(e.gte))) return false;
    return true;
  }
  return actual === expected;
}
export function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === "OR") return (expected as Row[]).some((w) => matches(row, w));
    if (key === "AND") return (expected as Row[]).every((w) => matches(row, w));
    if (key === "NOT") return !matches(row, expected as Row);
    if (toManyRelation[key] && !(key in row) && expected && typeof expected === "object") {
      const [child, foreignKey] = toManyRelation[key];
      const related = table(child).filter((r) => r[foreignKey] === row.id);
      const f = expected as { some?: Row; none?: Row; every?: Row };
      if (f.some && !related.some((r) => matches(r, f.some))) return false;
      if (f.none && related.some((r) => matches(r, f.none))) return false;
      if (f.every && !related.every((r) => matches(r, f.every))) return false;
      return true;
    }
    if (relationTable[key] && !(key in row) && `${key}Id` in row) {
      const related = table(relationTable[key]).find((r) => r.id === row[`${key}Id`]);
      return !!related && matches(related, expected as Row);
    }
    if (!(key in row) && expected && typeof expected === "object" && !(expected instanceof Date))
      return matches(row, expected as Row); // compound unique, e.g. userId_courseId_batchCode
    return matchValue(row[key], expected);
  });
}
function applyData(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (value === Prisma.DbNull || value === Prisma.JsonNull) row[key] = null;
    else if (value && typeof value === "object" && "increment" in (value as Row))
      row[key] = ((row[key] as number) || 0) + ((value as Row).increment as number);
    else if (value && typeof value === "object" && "create" in (value as Row)) continue;
    else row[key] = value;
  }
  if (!(data.updatedAt instanceof Date)) row.updatedAt = new Date();
}
export const defaults: Record<string, Row> = {
  sirahOrder: { paymentState: "UNPAID", enrolmentState: "PENDING", revision: 0, paidMinor: 0, paidCount: 0, refundedMinor: 0, invitationState: "PENDING", method: null, discount: null, terms: null, providerOrderId: null, providerSubscriptionId: null, providerPlanId: null, providerCustomerId: null, checkoutToken: null, cancelledAt: null, accessEndsAt: null, programmeStart: null, programmeEnd: null, nextBillingAt: null, registrationId: null, groupAddedAt: null, groupAddedBy: null, leftType: null, leftReason: null, leftReasonBy: null, leftReasonAt: null, excludedAt: null, excludedBy: null, archivedAt: null, phoneE164: "", paymentLinkSentAt: null, paymentLinkSentBy: null },
  user: { status: "ACTIVE", role: "STUDENT" },
};
function attach(row: Row, shape?: Row) {
  if (!shape) return { ...row };
  const out: Row = { ...row };
  for (const [key, spec] of Object.entries(shape)) {
    if (!spec) continue;
    if (relationTable[key] && `${key}Id` in row) {
      const related = table(relationTable[key]).find((r) => r.id === row[`${key}Id`]);
      out[key] = related ? { ...related } : null;
    } else if (key === "paymentPlan" && !(key in row)) {
      const plan = table("sirahPaymentPlan").find((r) => r.orderId === row.id);
      const nested = spec as { include?: Row; select?: Row };
      out[key] = plan ? attach(plan, nested.include || nested.select) : null;
    } else if (key === "periods" && "orderId" in row) {
      out[key] = table("sirahPaymentPeriod").filter((period) => period.planId === row.id).map((period) => ({ ...period, payments: table("sirahLedgerPayment").filter((payment) => payment.periodId === period.id).map((payment) => ({ ...payment })) }));
    } else if (!(key in row)) {
      const child = key === "audits" ? "sirahAudit" : key === "events" ? "sirahPaymentEvent" : key === "notifications" ? "sirahNotification" : key === "receipts" ? "sirahReceipt" : key === "ledgerPayments" ? "sirahLedgerPayment" : "";
      out[key] = child ? table(child).filter((r) => r.orderId === row.id).map((r) => ({ ...r })) : [];
    }
  }
  return out;
}
function delegate(name: string) {
  const rows = () => table(name);
  /** `orderBy: { createdAt }` is honoured; rows written in the same millisecond count as in insertion order. */
  const first = (args: Row = {}) => {
    const hit = rows().filter((r) => matches(r, args.where as Row));
    const by = [args.orderBy ?? []].flat()[0] as { createdAt?: string } | undefined;
    if (!by?.createdAt || hit.some((r) => !(r.createdAt instanceof Date))) return hit[0];
    hit.sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime());
    return by.createdAt === "desc" ? hit.at(-1) : hit[0];
  };
  const api = {
    findUnique: async (args: Row) => { const r = first(args); return r ? attach(r, (args.include || args.select) as Row) : null; },
    findFirst: async (args: Row = {}) => { const r = first(args); return r ? attach(r, (args.include || args.select) as Row) : null; },
    findUniqueOrThrow: async (args: Row) => { const r = first(args); if (!r) throw new Error(`${name} not found`); return attach(r, (args.include || args.select) as Row); },
    findFirstOrThrow: async (args: Row) => api.findUniqueOrThrow(args),
    findMany: async (args: Row = {}) => {
      let hit = rows().filter((r) => matches(r, args.where as Row));
      if (Array.isArray(args.distinct)) {
        const seen = new Set<string>();
        hit = hit.filter((r) => { const key = JSON.stringify((args.distinct as string[]).map((k) => r[k])); if (seen.has(key)) return false; seen.add(key); return true; });
      }
      return hit.map((r) => attach(r, (args.include || args.select) as Row));
    },
    groupBy: async (args: Row) => {
      const groups = new Map<string, Row>();
      for (const r of rows().filter((x) => matches(x, args.where as Row))) {
        const by = args.by as string[];
        const key = JSON.stringify(by.map((k) => r[k]));
        const group = groups.get(key) ?? { ...Object.fromEntries(by.map((k) => [k, r[k]])), _count: { _all: 0 }, _max: {} };
        (group._count as { _all: number })._all += 1;
        for (const field of Object.keys((args._max as Row) ?? {})) {
          const max = (group._max as Row)[field] as number | Date | undefined;
          const value = r[field] as number | Date | undefined;
          if (value !== undefined && value !== null && (max === undefined || value > max)) (group._max as Row)[field] = value;
        }
        groups.set(key, group);
      }
      return [...groups.values()];
    },
    count: async (args: Row = {}) => rows().filter((r) => matches(r, args.where as Row)).length,
    create: async (args: Row) => {
      const row: Row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...(defaults[name] || {}) };
      applyData(row, args.data as Row);
      // Nested create of a conversation's participants (the Phase 1 / Majlis messaging tables).
      const nestedParticipants = (args.data as Row).participants as Row | undefined;
      if (name === "conversation" && nestedParticipants?.create)
        for (const p of [nestedParticipants.create].flat() as Row[]) table("conversationParticipant").push({ id: randomUUID(), createdAt: new Date(), joinedAt: new Date(), lastReadSequence: 0, leftAt: null, mutedUntil: null, conversationId: row.id, ...p });
      const nestedProfile = (args.data as Row).studentProfile as Row | undefined;
      if (nestedProfile?.create) table("studentProfile").push({ id: randomUUID(), userId: row.id, ...(nestedProfile.create as Row) });
      rows().push(row);
      return { ...row };
    },
    createMany: async (args: Row) => { for (const data of args.data as Row[]) await api.create({ data }); return { count: (args.data as Row[]).length }; },
    update: async (args: Row) => { const r = first(args); if (!r) throw new Error(`${name} not found for update`); applyData(r, args.data as Row); return { ...r }; },
    updateMany: async (args: Row) => { const hit = rows().filter((r) => matches(r, args.where as Row)); hit.forEach((r) => applyData(r, args.data as Row)); return { count: hit.length }; },
    upsert: async (args: Row) => { const r = first(args); if (r) { applyData(r, args.update as Row); return { ...r }; } return api.create({ data: args.create }); },
    delete: async (args: Row) => { const r = first(args); tables.set(name, rows().filter((x) => x !== r)); return r; },
    deleteMany: async (args: Row = {}) => { const keep = rows().filter((r) => !matches(r, args.where as Row)); const count = rows().length - keep.length; tables.set(name, keep); return { count }; },
  };
  return api;
}
/** `rowLocks`: SELECT ... FOR UPDATE finds its row, for services that lock an order first. */
export function installFakePrisma({ rowLocks = false } = {}) {
  process.env.DATABASE_URL = "mysql://fake-in-memory.invalid:1/never";
  const fakePrisma: Row = new Proxy({} as Row, {
    get(target, prop: string) {
      if (prop === "$transaction")
        return async (work: unknown) => (typeof work === "function" ? (work as (tx: unknown) => unknown)(fakePrisma) : Promise.all(work as Promise<unknown>[]));
      if (prop === "$queryRaw" || prop === "$queryRawUnsafe" || prop === "$executeRaw") return async () => (rowLocks ? [{ id: "locked" }] : []);
      if (prop === "$disconnect" || prop === "$connect") return async () => {};
      if (prop === "then") return undefined;
      if (!(prop in target)) target[prop] = delegate(prop);
      return target[prop];
    },
  });
  (globalThis as unknown as { prisma: unknown }).prisma = fakePrisma;
  return fakePrisma;
}
