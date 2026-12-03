"use client";

import { deleteAction, editAction, joinAction, muteAction, pinAction, reactAction, readAction, removeAction, reportAction, sendAction, slowModeAction } from "@/app/(app)/majlis/actions";
import type { MajlisApi } from "./api";

/* The real wiring: server actions for writes, GET routes for reads (polling
 * must not queue behind actions). */

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

async function postJson(url: string, body?: unknown) {
  const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

export const liveApi: MajlisApi = {
  poll: (id, since) => getJson(`/api/majlis/conversations/${encodeURIComponent(id)}/poll?since=${encodeURIComponent(since)}`),
  earlier: (id, before) => getJson(`/api/majlis/conversations/${encodeURIComponent(id)}/earlier?before=${before}`),
  thread: (id) => getJson(`/api/majlis/threads/${encodeURIComponent(id)}`),
  send: (input) => sendAction(input),
  edit: (id, body) => editAction(id, body),
  remove: (id) => deleteAction(id),
  react: (id, key) => reactAction(id, key),
  pin: (id, pinned) => pinAction(id, pinned),
  read: (id, sequence) => readAction(id, sequence),
  report: (id, reason, note) => reportAction(id, reason, note),
  moderate: (id) => removeAction(id),
  join: (id, join) => joinAction(id, join),
  mute: (id, hours) => muteAction(id, hours),
  slowMode: (id, seconds) => slowModeAction(id, seconds),
  async upload(conversationId, file) {
    try {
      const created = await postJson("/api/majlis/uploads", { conversationId, filename: file.name, contentType: file.type || "application/octet-stream", size: file.size });
      if (!created.ok) return { ok: false, error: created.data.error || "That file can't be shared." };
      const put = await fetch(created.data.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
      if (!put.ok) return { ok: false, error: "The upload didn't finish. Try again." };
      const done = await postJson(`/api/majlis/uploads/${encodeURIComponent(created.data.id)}/complete`);
      if (!done.ok) return { ok: false, error: done.data.error || "The upload couldn't be checked. Try again." };
      return { ok: true, data: done.data };
    } catch {
      return { ok: false, error: "You seem to be offline. Try again." };
    }
  },
};
