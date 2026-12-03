"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { MajlisError, requireMember } from "@/lib/majlis/access";
import { createGroup, joinGroup, muteConversation, openDm, setSlowMode } from "@/lib/majlis/conversations";
import { deleteMessage, editMessage, markRead, sendMessage, setPinned, toggleReaction } from "@/lib/majlis/messages";
import { removeMessage, reportMessage } from "@/lib/majlis/moderation";

/* Majlis actions. Each resolves the signed-in member on the server; the
 * domain functions then run the conversation / message policy before they
 * read or write. Nothing here trusts an identity from the browser. */

export type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(where: string, fn: (actor: NonNullable<Awaited<ReturnType<typeof requireMember>>>) => Promise<T>): Promise<Result<T>> {
  const actor = await requireMember();
  if (!actor) return { ok: false, error: "The Majlis is open to enrolled students, teachers and the team." };
  try {
    return { ok: true, data: await fn(actor) };
  } catch (error) {
    if (error instanceof MajlisError) return { ok: false, error: error.message };
    console.error(`[majlis] ${where} failed`, error instanceof Error ? error.name : "error");
    return { ok: false, error: "That didn't work. Please try again." };
  }
}

export async function sendAction(input: { conversationId: string; body: string; parentId?: string | null; attachmentIds?: string[]; clientId?: string }) {
  return run("send", (actor) => sendMessage(actor, input));
}

export async function editAction(messageId: string, body: string) {
  return run("edit", async (actor) => {
    await editMessage(actor, messageId, body);
    return null;
  });
}

export async function deleteAction(messageId: string) {
  return run("delete", async (actor) => {
    await deleteMessage(actor, messageId);
    return null;
  });
}

export async function reactAction(messageId: string, key: string) {
  return run("react", async (actor) => {
    await toggleReaction(actor, messageId, key);
    return null;
  });
}

export async function pinAction(messageId: string, pinned: boolean) {
  return run("pin", async (actor) => {
    await setPinned(actor, messageId, pinned);
    return null;
  });
}

export async function readAction(conversationId: string, sequence: number) {
  return run("read", async (actor) => {
    await markRead(actor, conversationId, sequence);
    return null;
  });
}

export async function reportAction(messageId: string, reason: string, note: string) {
  return run("report", async (actor) => {
    await reportMessage(actor, messageId, { reason, note });
    return null;
  });
}

export async function removeAction(messageId: string) {
  return run("remove", async (actor) => {
    await removeMessage(actor, messageId);
    return null;
  });
}

export async function joinAction(conversationId: string, join: boolean) {
  const result = await run("join", async (actor) => {
    await joinGroup(actor, conversationId, join);
    return null;
  });
  revalidatePath("/majlis", "layout");
  return result;
}

export async function muteAction(conversationId: string, hours: number | null) {
  return run("mute", async (actor) => {
    await muteConversation(actor, conversationId, hours);
    return null;
  });
}

export async function slowModeAction(conversationId: string, seconds: number) {
  const result = await run("slow mode", async (actor) => {
    await setSlowMode(actor, conversationId, seconds);
    return null;
  });
  revalidatePath(`/majlis/${conversationId}`);
  return result;
}

export async function createGroupAction(_state: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const result = await run("create group", (actor) =>
    createGroup(actor, { title: String(form.get("title") ?? ""), description: String(form.get("description") ?? ""), cohortId: String(form.get("cohortId") ?? "") || null }),
  );
  if (!result.ok) return { error: result.error };
  revalidatePath("/majlis", "layout");
  redirect(`/majlis/${result.data}`);
}

/** Message a member: open (or find) the DM, then go to it. */
export async function messageMemberAction(targetUserId: string) {
  const result = await run("open dm", (actor) => openDm(actor, targetUserId));
  if (!result.ok) return result;
  revalidatePath("/majlis", "layout");
  redirect(`/majlis/${result.data}`);
}
