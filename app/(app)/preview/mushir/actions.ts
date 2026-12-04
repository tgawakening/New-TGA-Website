"use server";

import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { VIEW_LABELS, type AppView } from "@/lib/app/nav";
import type { MushirReply } from "@/lib/mushir/types";
import { previewAsk } from "./scenario";

/* Design preview only (same gate as the page): development, or the Super Admin. */
export async function previewMushirAsk(view: string, body: { question?: string; topicId?: string }, opts: { llm: boolean; capped: boolean }): Promise<MushirReply> {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") throw new Error("Not available.");
  const v = (Object.keys(VIEW_LABELS) as AppView[]).find((x) => x === view) ?? "student";
  const question = typeof body.question === "string" ? body.question.slice(0, 500) : undefined;
  const topicId = typeof body.topicId === "string" ? body.topicId.slice(0, 64) : undefined;
  return previewAsk([v], { question, topicId }, { llm: Boolean(opts.llm), capped: Boolean(opts.capped) });
}
