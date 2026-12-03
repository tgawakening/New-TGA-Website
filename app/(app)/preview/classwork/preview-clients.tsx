"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { PreviewPayload } from "@/lib/files/preview-payload";
import type { StudentTaskData } from "@/lib/classwork/student-task";
import type { ReviewSubmission } from "@/lib/classwork/review";
import { PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";
import { PreviewTheme } from "@/components/app/preview-theme";
import { TaskPanel } from "@/components/classwork/task-panel";
import { ReviewWorkspace, type ReviewActions, type WorkspaceData } from "@/components/classwork/review-workspace";

/* DESIGN PREVIEW ONLY: the real components with in-memory actions and the
 * generated sample files from /preview/files/sample. */

const SAMPLE = "/preview/files/sample";
const base = { message: null, canRetry: false, expiresIn: 600, deck: false, downloadUrl: null } as const;
const FILES: Record<string, PreviewPayload> = {
  doc: { ...base, id: "doc", title: "my-worksheet.pdf", filename: "my-worksheet.pdf", kind: "pdf", status: "READY", url: `${SAMPLE}/doc.pdf`, pageCount: 3 },
  photo: { ...base, id: "photo", title: "map-photo.png", filename: "map-photo.png", kind: "image", status: "READY", url: `${SAMPLE}/photo.png`, pageCount: null },
  notes: { ...base, id: "notes", title: "Reading notes", filename: "reading-notes.pdf", kind: "pdf", status: "READY", url: `${SAMPLE}/notes.pdf`, pageCount: 2 },
};
const THUMBS: Record<string, string> = { doc: "thumb-doc.png", photo: "thumb-photo.png", notes: "thumb-notes.png", deck: "thumb-deck.png" };

export const SAMPLE_SOURCE: PreviewSource = {
  async load(id) {
    const data = FILES[id];
    return data ? { state: "ready", data } : { state: "error", message: "Not found." };
  },
  async retry() {
    return false;
  },
  thumbnail: (id) => `${SAMPLE}/${THUMBS[id] ?? "none.png"}`,
};

export function PreviewThemeSetter({ theme }: { theme: "light" | "dark" | null }) {
  return <PreviewTheme theme={theme} />;
}

export function PreviewTaskPanel({ data }: { data: StudentTaskData }) {
  const actions = React.useMemo(
    () => ({
      submit: async () => ({ submittedAt: new Date().toISOString() }),
      reply: async () => ({ ok: true as const, data: data.submission! }),
      audioHref: () => "/preview/files/sample/voice-note.webm",
    }),
    [data.submission],
  );
  return (
    <PreviewSourceProvider value={SAMPLE_SOURCE}>
      <TaskPanel data={data} actions={actions} fileSource={SAMPLE_SOURCE} uploadEnabled={false} />
    </PreviewSourceProvider>
  );
}

export function PreviewReviewWorkspace({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const ref = React.useRef<ReviewSubmission | null>(data.current);
  const actions = React.useMemo<ReviewActions>(() => {
    const ok = (next: ReviewSubmission) => {
      ref.current = next;
      return { ok: true as const, data: next };
    };
    const cur = () => ref.current!;
    return {
      setState: async (_id, action) => ok({ ...cur(), status: action === "complete" ? "REVIEWED" : action === "revise" ? "RETURNED_FOR_REVISION" : "IN_REVIEW", outcome: action === "complete" ? "COMPLETE" : action === "revise" ? "REVISE" : null }),
      release: async (ids) => ({ ok: true, data: { released: ids.length, notified: ids.length } }),
      addComment: async (_id, body, isPrivate) => ok({ ...cur(), comments: [...cur().comments, { id: `c${Date.now()}`, authorRole: "TEACHER", authorName: "You", mine: true, body, isPrivate, hasAudio: false, audioDurationMs: null, visible: false, createdAt: new Date().toISOString() }] }),
      addAnnotation: async (_id, input) => ok({ ...cur(), annotations: [...cur().annotations, { id: `a${Date.now()}`, fileId: input.fileId, page: input.page, type: input.type, x: input.x, y: input.y, w: input.w ?? null, h: input.h ?? null, path: input.path ?? null, body: input.body ?? null, color: input.color, released: false }] }),
      deleteAnnotation: async (_id, annotationId) => ok({ ...cur(), annotations: cur().annotations.filter((a) => a.id !== annotationId) }),
      score: async (_id, level) => ok({ ...cur(), score: level }),
      saveToBank: async () => ({ ok: true, data: { id: "saved" } }),
      voiceNote: async (_id, _audio, ms) => ok({ ...cur(), comments: [...cur().comments, { id: `v${Date.now()}`, authorRole: "TEACHER", authorName: "You", mine: true, body: null, isPrivate: false, hasAudio: true, audioDurationMs: ms, visible: false, createdAt: new Date().toISOString() }] }),
      audioHref: () => "/preview/files/sample/voice-note.webm",
    };
  }, []);
  return (
    <PreviewSourceProvider value={SAMPLE_SOURCE}>
      <ReviewWorkspace data={data} actions={actions} onNavigate={(href) => router.push(href, { scroll: false })} resourceSource={SAMPLE_SOURCE} />
    </PreviewSourceProvider>
  );
}

export function SampleSource({ children }: { children: React.ReactNode }) {
  return <PreviewSourceProvider value={SAMPLE_SOURCE}>{children}</PreviewSourceProvider>;
}
