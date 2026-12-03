import type { AttachmentView, MessageView, PollResult, ThreadView } from "@/lib/majlis/types";

/* What the conversation view needs from the server. The app wires these to
 * the real server actions and API routes (live-api.ts); the design preview
 * swaps in an in-memory implementation. Every call is re-authorised on the
 * server; the client never decides who may do what. */

export type ApiResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export type MajlisApi = {
  poll: (conversationId: string, since: string) => Promise<PollResult | null>;
  earlier: (conversationId: string, before: number) => Promise<{ messages: MessageView[]; hasEarlier: boolean } | null>;
  thread: (messageId: string) => Promise<ThreadView | null>;
  send: (input: { conversationId: string; body: string; parentId?: string | null; attachmentIds?: string[]; clientId: string }) => Promise<ApiResult<string>>;
  edit: (messageId: string, body: string) => Promise<ApiResult>;
  remove: (messageId: string) => Promise<ApiResult>;
  react: (messageId: string, key: string) => Promise<ApiResult>;
  pin: (messageId: string, pinned: boolean) => Promise<ApiResult>;
  read: (conversationId: string, sequence: number) => Promise<ApiResult>;
  report: (messageId: string, reason: string, note: string) => Promise<ApiResult>;
  moderate: (messageId: string) => Promise<ApiResult>;
  join: (conversationId: string, join: boolean) => Promise<ApiResult>;
  mute: (conversationId: string, hours: number | null) => Promise<ApiResult>;
  slowMode: (conversationId: string, seconds: number) => Promise<ApiResult>;
  upload: (conversationId: string, file: File) => Promise<ApiResult<AttachmentView>>;
};

export const newClientId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`);
