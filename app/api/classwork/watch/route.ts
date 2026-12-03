import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSessionIdentity } from "@/lib/auth/session";
import { studentMayWatch } from "@/lib/classwork/live-classes";
import { isAllowedRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({ key: z.string().regex(/^(zoom|external):[A-Za-z0-9_-]{1,191}$/), position: z.number().min(0).max(24 * 3600), duration: z.number().min(0).max(24 * 3600).optional(), ended: z.boolean().optional() });

/** POST /api/classwork/watch: a student's progress through a recording they may
 * watch (the same rule as playback), for the "watched" tick. Watched at 90 %. */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Forbidden." }, { status: 403, headers });
  const user = await getSessionIdentity(request);
  if (!user) return Response.json({ error: "Sign in." }, { status: 401, headers });
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid." }, { status: 400, headers });
  const { key, position, duration, ended } = parsed.data;
  if (!(await studentMayWatch(user.id, key))) return Response.json({ error: "Not found." }, { status: 404, headers });
  const done = Boolean(ended) || Boolean(duration && duration > 0 && position / duration >= 0.9);
  const existing = await prisma.recordingWatch.findUnique({ where: { studentUserId_recordingKey: { studentUserId: user.id, recordingKey: key } } });
  await prisma.recordingWatch.upsert({
    where: { studentUserId_recordingKey: { studentUserId: user.id, recordingKey: key } },
    create: { studentUserId: user.id, recordingKey: key, lastPositionSec: Math.round(position), watchedAt: done ? new Date() : null },
    update: { lastPositionSec: Math.round(position), ...(done && !existing?.watchedAt ? { watchedAt: new Date() } : {}) },
  });
  return Response.json({ watched: done || Boolean(existing?.watchedAt) }, { headers });
}
