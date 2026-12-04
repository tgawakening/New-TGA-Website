import "server-only";
import { prisma } from "@/lib/prisma";
import type { ChatUsage } from "./provider";

/* Daily caps for model answers, enforced on the server (MushirUsage table).
 * Reserve-then-check: the user's row is incremented first and rolled back if
 * that puts it over a cap, so concurrent requests cannot all slip under the
 * per-user cap. The global cap is a sum over today's rows; concurrent requests
 * at the very edge can overshoot it by a request or two, which is acceptable
 * for a cost guard (the provider's own spend cap is the hard stop).
 * Guided answers, deferrals and "I don't know" never touch these counters. */

export type UsageStore = {
  increment(principalKey: string, day: string): Promise<number>;
  decrement(principalKey: string, day: string): Promise<void>;
  total(day: string): Promise<number>;
  addTokens(principalKey: string, day: string, usage: ChatUsage): Promise<void>;
};

export type Reservation = { ok: true; day: string } | { ok: false; scope: "user" | "global" };

export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

export const prismaUsageStore: UsageStore = {
  async increment(principalKey, day) {
    const row = await prisma.mushirUsage.upsert({
      where: { principalKey_day: { principalKey, day } },
      create: { principalKey, day, count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    });
    return row.count;
  },
  async decrement(principalKey, day) {
    await prisma.mushirUsage.updateMany({ where: { principalKey, day, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
  },
  async total(day) {
    const sum = await prisma.mushirUsage.aggregate({ where: { day }, _sum: { count: true } });
    return sum._sum.count ?? 0;
  },
  async addTokens(principalKey, day, usage) {
    await prisma.mushirUsage.updateMany({
      where: { principalKey, day },
      data: { promptTokens: { increment: usage.promptTokens }, completionTokens: { increment: usage.completionTokens } },
    });
  },
};

export async function reserve(store: UsageStore, principalKey: string, limits: { perUserDaily: number; globalDaily: number }, now = new Date()): Promise<Reservation> {
  const day = utcDay(now);
  if (limits.perUserDaily <= 0) return { ok: false, scope: "user" };
  if (limits.globalDaily <= 0) return { ok: false, scope: "global" };
  const mine = await store.increment(principalKey, day);
  if (mine > limits.perUserDaily) {
    await store.decrement(principalKey, day);
    return { ok: false, scope: "user" };
  }
  const all = await store.total(day);
  if (all > limits.globalDaily) {
    await store.decrement(principalKey, day);
    return { ok: false, scope: "global" };
  }
  return { ok: true, day };
}
