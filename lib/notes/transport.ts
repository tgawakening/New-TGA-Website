import type { StudentNote } from "./notes";
import type { NoteTransport, SavedNote, SaveResult } from "./sync";

/* The browser's side of app/api/classwork/notes/[scopeId]. Client-safe. */

export const noteUrl = (scopeId: string, part = "") => `/api/classwork/notes/${encodeURIComponent(scopeId)}${part}`;
/** Browsers let a page that is closing finish requests up to 64 KB. */
const KEEPALIVE_BYTES = 60_000;
const TIMEOUT_MS = 20_000;

export async function noteRequest(url: string, init: RequestInit = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: abort.signal, ...init });
    const body = (await response.json().catch(() => null)) as { error?: string; note?: StudentNote | null; updatedAt?: string | null } | null;
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}
export const jsonBody = (method: "POST" | "PUT", value: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });

export function noteTransport(scopeId: string): NoteTransport {
  const url = noteUrl(scopeId);
  return {
    async load(): Promise<SavedNote | null | undefined> {
      const { status, body } = await noteRequest(url);
      return status === 200 && body ? (body.note ?? null) : undefined;
    },
    async save(input, { leaving }): Promise<SaveResult> {
      const init = jsonBody("PUT", input);
      const keepalive = leaving && new Blob([init.body as string]).size < KEEPALIVE_BYTES;
      const { status, body } = await noteRequest(url, { ...init, keepalive });
      if (status === 200 && body && body.updatedAt !== undefined) return { kind: "saved", updatedAt: body.updatedAt };
      if (status === 409 && body?.note) return { kind: "conflict", note: body.note };
      const refused = status === 400 || status === 403 || status === 404 || status === 422;
      return { kind: "failed", retry: !refused, message: refused || status === 401 ? body?.error : undefined };
    },
  };
}
