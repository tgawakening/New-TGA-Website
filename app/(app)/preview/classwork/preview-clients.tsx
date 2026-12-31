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
import { RubricLibrary } from "@/components/classwork/rubric-library";
import type { RubricSummary } from "@/lib/classwork/rubrics";
import { BUILT_IN_RUBRIC_ID, levelsFromInput } from "@/lib/classwork/status";
import type { SessionNotesData } from "@/lib/notes/notes";
import { SessionView } from "@/components/classwork/session-view";
import type { NoteTransport } from "@/lib/notes/sync";
import { NotesIndex, SessionNotes } from "@/components/classwork/notes-review";
import type { NotesIndexData } from "@/lib/notes/notes";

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
      setRubric: async (_taskId, templateId) => {
        const option = data.rubricChoice?.options.find((o) => o.id === templateId);
        if (!option) return { ok: false, error: "That rubric is not available." };
        return { ok: true, data: { templateId: option.id === BUILT_IN_RUBRIC_ID ? null : option.id, name: option.name, levels: option.levels } };
      },
      markedHref: (fileId) => `/preview/files/sample/marked-${fileId}.pdf?download=1`,
    };
  }, [data.rubricChoice]);
  return (
    <PreviewSourceProvider value={SAMPLE_SOURCE}>
      <ReviewWorkspace data={data} actions={actions} onNavigate={(href) => router.push(href, { scroll: false })} resourceSource={SAMPLE_SOURCE} />
    </PreviewSourceProvider>
  );
}

export function SampleSource({ children }: { children: React.ReactNode }) {
  return <PreviewSourceProvider value={SAMPLE_SOURCE}>{children}</PreviewSourceProvider>;
}

/** The rubric library with in-memory saves (nothing is stored). */
export function PreviewRubricLibrary({ rubrics, initialEdit }: { rubrics: RubricSummary[]; initialEdit: string | null }) {
  const ref = React.useRef(rubrics);
  const actions = React.useMemo(
    () => ({
      save: async (id: string | null, input: { name: string; levels: { label: string; descriptor: string }[] }) => {
        const levels = levelsFromInput(input);
        const existing = ref.current.find((r) => r.id === id);
        const saved: RubricSummary = existing ? { ...existing, name: input.name, levels } : { id: `new-${Date.now()}`, name: input.name, levels, builtIn: false, canEdit: true, taskCount: 0, scoreCount: 0, updatedAt: new Date().toISOString() };
        ref.current = existing ? ref.current.map((r) => (r.id === id ? saved : r)) : [...ref.current, saved];
        return { ok: true as const, data: { id: saved.id, rubrics: ref.current } };
      },
      archive: async (id: string) => {
        ref.current = ref.current.filter((r) => r.id !== id);
        return { ok: true as const, data: ref.current };
      },
    }),
    [],
  );
  return <RubricLibrary rubrics={rubrics} actions={actions} backHref="/preview/classwork?screen=queue" initialEdit={initialEdit} />;
}

/** Saves in the page only: nothing reaches a server. */
const sampleTransport = (): NoteTransport => {
  let saved: { doc: Parameters<NoteTransport["save"]>[0]["doc"]; updatedAt: string } | null | undefined;
  return {
    load: async () => saved,
    save: async ({ doc }) => {
      saved = { doc, updatedAt: new Date().toISOString() };
      return { kind: "saved", updatedAt: saved.updatedAt };
    },
  };
};

export function PreviewSession({ notes, ...props }: React.ComponentProps<typeof SessionView>) {
  const [transport] = React.useState(sampleTransport);
  return <SessionView {...props} notes={notes && { ...notes, transport, fileSource: SAMPLE_SOURCE, sample: true }} />;
}

const notesPreview = (screen: string, role: string, student: string | null) => `/preview/classwork?screen=${screen}${role}${student ? `&student=${student}` : ""}`;

export function PreviewNotesIndex({ data, staff, student }: { data: NotesIndexData; staff: boolean; student: string | null }) {
  const role = staff ? "" : "&role=teacher";
  return <NotesIndex data={data} staff={staff} filters={{ cohort: null, student }} basePath="/preview/classwork" reviewHref={`/preview/classwork?screen=queue${role}`} sessionHref={(_id, s) => notesPreview("notes-session", role, s)} />;
}

export function PreviewSessionNotes(props: { data: SessionNotesData; staff: boolean; studentId: string | null }) {
  const role = props.staff ? "" : "&role=teacher";
  return <SessionNotes {...props} fileSource={SAMPLE_SOURCE} backHref={notesPreview("notes", role, null)} studentHref={(s) => notesPreview("notes-session", role, s)} />;
}
