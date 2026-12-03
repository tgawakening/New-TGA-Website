"use client";

import { useState } from "react";
import { MessagesApp } from "@/components/messaging/messages-app";
import type { MessagingWorkspace } from "@/components/messaging/workspace-data";

/* DESIGN PREVIEW only: answers the messaging API from sample data in the
 * browser, so the real MessagesApp renders a conversation without a database.
 * Installed before MessagesApp mounts; nothing here runs on a real route. */
type Thread = { id: string; conversationId: string; senderPrincipalId: string; sequence: string; body: string | null; createdAt: string; editedAt: string | null; deletedAt: string | null; attachments: never[] };

function installStub(thread: Thread[]) {
  if (typeof window === "undefined" || (window as { __tgaPreviewFetch?: boolean }).__tgaPreviewFetch) return;
  (window as { __tgaPreviewFetch?: boolean }).__tgaPreviewFetch = true;
  const real = window.fetch.bind(window);
  let sequence = thread.length;
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes("/api/v1/")) return real(input, init);
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (/\/conversations\/c1\/messages/.test(url) && init?.method === "POST") {
      const sent = JSON.parse(String(init.body ?? "{}")) as { body?: string };
      sequence += 1;
      return reply({ id: `m${sequence}`, conversationId: "c1", senderPrincipalId: "principal_student", sequence: String(sequence), body: sent.body ?? "", createdAt: new Date().toISOString(), editedAt: null, deletedAt: null, attachments: [] });
    }
    if (/\/conversations\/c1\/messages\?limit/.test(url)) return reply({ items: thread, hasMore: false });
    if (/\/messages\?/.test(url)) return reply({ items: [], hasMore: false });
    if (/\/conversations\?/.test(url)) return reply({ items: [], nextCursor: null });
    return reply({});
  };
}

export function MessagesPreview({ data, thread }: { data: MessagingWorkspace; thread: Thread[] }) {
  useState(() => installStub(thread));
  return <MessagesApp data={data} workspaceLabel="Sīrah classroom · Beyond Chronology" progressBase={null} initialConversation="c1" />;
}
