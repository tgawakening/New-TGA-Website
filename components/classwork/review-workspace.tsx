"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeftIcon,
  CheckCheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  HighlighterIcon,
  MapPinIcon,
  MousePointer2Icon,
  PenLineIcon,
  RotateCcwIcon,
  SendIcon,
  UndoIcon,
} from "lucide-react";
import type { ReviewSubmission, RosterEntry, TaskRubric } from "@/lib/classwork/review";
import type { RubricOption } from "@/lib/classwork/rubrics";
import { BUILT_IN_RUBRIC_ID, STAFF_STATUS_LABEL, TASK_TYPE_LABEL, parseTaskType, type RubricLevels, type SubmissionStatus } from "@/lib/classwork/status";
import { fileKind } from "@/lib/files/file-kind";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FileViewer } from "@/components/files/file-viewer-sheet";
import { TaskInstructions } from "./task-instructions";
import { TaskResourceChips } from "./task-resources";
import { RESOURCE_SOURCE, type PreviewSource } from "@/components/files/preview-source";
import type { StudentResource } from "@/lib/lms/content";
import { EmptyState } from "@/components/app/empty-state";
import { AnnotationLayer, type AnnotationColor, type AnnotationTool, type NewAnnotation } from "./annotation-layer";
import { RubricControl } from "./rubric-control";
import { CommentThread } from "./comment-thread";
import { VoiceNoteRecorder } from "./voice-note-recorder";
import { SharedLink } from "./shared-link";

/* The teacher / manager review workspace (Part C).
 * Left: the submitted file in the shared Phase 2 viewer, with the annotation
 * overlay (pin, highlight box, freehand pen). Right: status, rubric, the
 * private feedback thread with the comment bank and voice notes.
 * ← / → move between students; "Unreviewed only" narrows the roster;
 * "Return to students" releases every decided submission in one go.
 * All server calls come in as `actions`; each one is checked server-side. */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export type ReviewActions = {
  setState: (submissionId: string, action: "complete" | "revise" | "reopen") => Promise<Result<ReviewSubmission>>;
  release: (submissionIds: string[]) => Promise<Result<{ released: number; notified: number }>>;
  addComment: (submissionId: string, body: string, isPrivate: boolean) => Promise<Result<ReviewSubmission>>;
  addAnnotation: (submissionId: string, input: NewAnnotation & { fileId: string }) => Promise<Result<ReviewSubmission>>;
  deleteAnnotation: (submissionId: string, annotationId: string) => Promise<Result<ReviewSubmission>>;
  score: (submissionId: string, level: number) => Promise<Result<ReviewSubmission>>;
  saveToBank: (body: string) => Promise<Result<{ id: string }>>;
  voiceNote: (submissionId: string, audio: Blob, durationMs: number) => Promise<Result<ReviewSubmission>>;
  audioHref: (commentId: string) => string;
  /** Choose the task's rubric (only offered when rubricChoice.canChange). */
  setRubric?: (taskId: string, templateId: string) => Promise<Result<TaskRubric>>;
  /** Where "Download marked copy" points for a file. */
  markedHref?: (fileId: string) => string;
};

export type WorkspaceData = {
  basePath: string;
  queueHref: string;
  task: { id: string; title: string; body: string; type: string | null; dueAt: string | null; session: { id: string; title: string; startsAt: string } | null };
  /** Resources attached to the task that this reviewer may open (filtered on the server). */
  resources?: StudentResource[];
  roster: RosterEntry[];
  counts: { total: number; unreviewed: number; ready: number };
  filter: "all" | "unreviewed";
  current: ReviewSubmission | null;
  rubric: RubricLevels;
  /** The task's rubric and the library to choose from. */
  rubricChoice?: { currentId: string; name: string; options: RubricOption[]; canChange: boolean; manageHref: string };
  bank: { id: string; body: string; own: boolean }[];
};

/** A file the marked-copy export can flatten: a PDF, an image, or an Office file with its converted PDF ready. */
function canMark(file: { contentType: string; filename: string; previewStatus: string | null }) {
  const kind = fileKind(file.contentType, file.filename);
  return kind === "pdf" || kind === "image" || (kind === "office" && file.previewStatus === "READY");
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const STATUS_TONE: Record<SubmissionStatus, "neutral" | "brand" | "success" | "warning" | "outline"> = {
  SUBMITTED: "brand",
  IN_REVIEW: "neutral",
  REVIEWED: "success",
  RETURNED_FOR_REVISION: "warning",
  RELEASED: "outline",
};

export function ReviewWorkspace({ data, actions, onNavigate, resourceSource = RESOURCE_SOURCE }: { data: WorkspaceData; actions: ReviewActions; onNavigate: (href: string) => void; resourceSource?: PreviewSource }) {
  const [current, setCurrent] = React.useState(data.current);
  const [roster, setRoster] = React.useState(data.roster);
  const [fileId, setFileId] = React.useState(data.current?.files[0]?.id ?? null);
  const [tool, setTool] = React.useState<AnnotationTool>("none");
  const [color, setColor] = React.useState<AnnotationColor>("gold");
  const [busy, setBusy] = React.useState(false);
  const [rubric, setRubric] = React.useState({ id: data.rubricChoice?.currentId ?? BUILT_IN_RUBRIC_ID, name: data.rubricChoice?.name ?? "", levels: data.rubric });
  const incomingRubric = data.rubric;
  const incomingRubricId = data.rubricChoice?.currentId ?? BUILT_IN_RUBRIC_ID;
  const incomingRubricName = data.rubricChoice?.name ?? "";
  React.useEffect(() => setRubric({ id: incomingRubricId, name: incomingRubricName, levels: incomingRubric }), [incomingRubric, incomingRubricId, incomingRubricName]);

  // A new student (navigation) or fresh server data replaces local state.
  const incomingCurrent = data.current;
  const incomingRoster = data.roster;
  React.useEffect(() => {
    setCurrent(incomingCurrent);
    setRoster(incomingRoster);
    setFileId(incomingCurrent?.files[0]?.id ?? null);
  }, [incomingCurrent, incomingRoster]);

  const index = current ? roster.findIndex((r) => r.id === current.id) : -1;
  const href = React.useCallback((id: string | null, filter = data.filter) => {
    const q = new URLSearchParams();
    if (id) q.set("s", id);
    if (filter === "unreviewed") q.set("filter", "unreviewed");
    const s = q.toString();
    return s ? `${data.basePath}?${s}` : data.basePath;
  }, [data.basePath, data.filter]);
  const go = React.useCallback((delta: number) => {
    const next = roster[index + delta];
    if (next) onNavigate(href(next.id));
  }, [href, index, onNavigate, roster]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (event.altKey || event.ctrlKey || event.metaKey || el?.closest("input, textarea, select, [contenteditable=true], [role=radiogroup]")) return;
      if (event.key === "ArrowRight") go(1);
      else if (event.key === "ArrowLeft") go(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  /** Run an action that returns the refreshed submission; keep the roster row in step. */
  const run = async (work: () => Promise<Result<ReviewSubmission>>, success?: string, optimistic?: ReviewSubmission["status"]) => {
    setBusy(true);
    // Optimistic: the chosen state shows at once; the server's answer replaces
    // it, or the previous state comes back with the reason.
    const before = { current, roster };
    if (optimistic && current) {
      const id = current.id;
      setCurrent((c) => (c ? { ...c, status: optimistic } : c));
      setRoster((rows) => rows.map((r) => (r.id === id ? { ...r, status: optimistic } : r)));
    }
    const result = await work();
    setBusy(false);
    if (!result.ok) {
      if (optimistic) {
        setCurrent(before.current);
        setRoster(before.roster);
      }
      toast.error(result.error);
      return false;
    }
    setCurrent(result.data);
    setRoster((rows) => rows.map((r) => (r.id === result.data.id ? { ...r, status: result.data.status, outcome: result.data.outcome, score: result.data.score } : r)));
    if (success) toast.success(success);
    return true;
  };

  const readyIds = roster.filter((r) => r.status === "REVIEWED" || r.status === "RETURNED_FOR_REVISION").map((r) => r.id);
  const release = async () => {
    setBusy(true);
    const result = await actions.release(readyIds);
    setBusy(false);
    if (!result.ok) return void toast.error(result.error);
    setRoster((rows) => rows.map((r) => (readyIds.includes(r.id) ? { ...r, status: "RELEASED" } : r)));
    if (current && readyIds.includes(current.id)) setCurrent({ ...current, status: "RELEASED" });
    toast.success(`Returned ${result.data.released} ${result.data.released === 1 ? "piece" : "pieces"} of work`, { description: `${result.data.notified} ${result.data.notified === 1 ? "student was" : "students were"} notified once each.` });
  };

  const numbering = React.useMemo(() => {
    const map = new Map<string, number>();
    let n = 0;
    for (const a of current?.annotations ?? []) if (a.fileId === fileId && (a.type === "pin" || a.type === "text")) map.set(a.id, ++n);
    return map;
  }, [current?.annotations, fileId]);

  const [exporting, setExporting] = React.useState(false);
  /** Fetch the marked copy, so a refusal shows as a message rather than a saved error file. */
  const downloadMarked = async (href: string) => {
    setExporting(true);
    try {
      const response = await fetch(href, { credentials: "same-origin" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        return void toast.error(body.error || "The marked copy could not be made.");
      }
      const blob = await response.blob();
      const named = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = named ? decodeURIComponent(named) : "marked-copy.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.error("You seem to be offline. Try again.");
    } finally {
      setExporting(false);
    }
  };

  const chooseRubric = async (templateId: string) => {
    if (!actions.setRubric || templateId === rubric.id) return;
    setBusy(true);
    const result = await actions.setRubric(data.task.id, templateId);
    setBusy(false);
    if (!result.ok) return void toast.error(result.error);
    const hadScores = roster.some((r) => r.score != null);
    setRubric({ id: result.data.templateId ?? BUILT_IN_RUBRIC_ID, name: result.data.name, levels: result.data.levels });
    // Scores given on the old scale no longer count on this one.
    setRoster((rows) => rows.map((r) => ({ ...r, score: null })));
    toast.success(`Now scoring with “${result.data.name}”`, hadScores ? { description: "Work scored on the previous rubric needs a new score." } : undefined);
  };
  // A score counts only on the rubric it was given under (null = built-in).
  const scoreHere = current && (!data.rubricChoice || (current.scoreRubricId ?? BUILT_IN_RUBRIC_ID) === rubric.id) ? current.score : null;
  const rescore = current?.score != null && scoreHere == null;

  const decided = current && (current.status === "REVIEWED" || current.status === "RETURNED_FOR_REVISION");
  const released = current?.status === "RELEASED";
  const file = current?.files.find((f) => f.id === fileId) ?? null;
  const type = parseTaskType(data.task.type);

  return (
    <div className="flex flex-col gap-4">
      {/* Task header and roster navigation */}
      <Card className="gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href={data.queueHref} className="mb-1 inline-flex min-h-9 items-center gap-1.5 rounded-sm text-sm font-semibold text-primary hover:underline">
              <ArrowLeftIcon className="size-4" aria-hidden="true" /> Review queue
            </Link>
            <h1 className="text-2xl leading-tight font-bold text-balance">{data.task.title}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {type && <Badge tone="brand">{TASK_TYPE_LABEL[type]}</Badge>}
              {data.task.session && <span>{data.task.session.title}</span>}
              {data.task.dueAt && <span>· Due {dateFmt.format(new Date(data.task.dueAt))}</span>}
              <span>
                · {data.counts.total} handed in, {data.counts.unreviewed} to review
              </span>
            </p>
            {data.resources && data.resources.length > 0 && (
              <div className="mt-3">
                <TaskResourceChips resources={data.resources} source={resourceSource} />
              </div>
            )}
          </div>
          <Button onClick={release} disabled={busy || readyIds.length === 0} className="shrink-0">
            <SendIcon aria-hidden="true" /> Return to students{readyIds.length ? ` (${readyIds.length})` : ""}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div role="radiogroup" aria-label="Show" className="inline-flex rounded-full border border-border bg-muted p-1">
            {(["all", "unreviewed"] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={data.filter === f}
                onClick={() => onNavigate(href(null, f))}
                className={cn("min-h-9 rounded-full px-4 text-sm font-semibold transition-colors duration-150", data.filter === f ? "bg-card shadow-card" : "text-muted-foreground hover:text-foreground")}
              >
                {f === "all" ? "Everyone" : "Unreviewed only"}
              </button>
            ))}
          </div>
          {current && (
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="icon" onClick={() => go(-1)} disabled={index <= 0} aria-keyshortcuts="ArrowLeft">
                <ChevronLeftIcon aria-hidden="true" />
                <span className="sr-only">Previous student</span>
              </Button>
              <p className="min-w-28 text-center text-sm tabular-nums" aria-live="polite">
                <span className="font-semibold">{current.student.name}</span>
                <br />
                <span className="text-muted-foreground">
                  {index + 1} of {roster.length}
                </span>
              </p>
              <Button variant="secondary" size="icon" onClick={() => go(1)} disabled={index < 0 || index >= roster.length - 1} aria-keyshortcuts="ArrowRight">
                <ChevronRightIcon aria-hidden="true" />
                <span className="sr-only">Next student</span>
              </Button>
              <span className="hidden text-xs text-muted-foreground lg:inline">
                <kbd className="rounded border border-border px-1">←</kbd> <kbd className="rounded border border-border px-1">→</kbd>
              </span>
            </div>
          )}
        </div>

        {roster.length > 0 && (
          <nav aria-label="Students" className="-mx-1 overflow-x-auto pb-1">
            <ul className="flex gap-2 px-1">
              {roster.map((r) => (
                <li key={r.id}>
                  <Link
                    href={href(r.id)}
                    aria-current={r.id === current?.id ? "page" : undefined}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm whitespace-nowrap transition-colors duration-150",
                      r.id === current?.id ? "border-primary bg-accent font-semibold text-accent-foreground" : "border-border bg-card hover:border-primary/60",
                    )}
                  >
                    <span aria-hidden="true" className={cn("size-2 rounded-full", r.status === "SUBMITTED" || r.status === "IN_REVIEW" ? "bg-primary" : r.status === "RELEASED" ? "bg-muted-foreground/40" : r.status === "RETURNED_FOR_REVISION" ? "bg-warning" : "bg-success")} />
                    {r.studentName}
                    <span className="sr-only">, {STAFF_STATUS_LABEL[r.status]}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </Card>

      {!current ? (
        <Card>
          {data.counts.total === 0 ? (
            <EmptyState illustration="tasks" title="No work has been handed in for this task yet." action={{ label: "Back to the queue", href: data.queueHref }} />
          ) : (
            <EmptyState illustration="path" title="Everything here has been reviewed. Mā shāʾ Allāh!" action={{ label: "Show everyone", href: href(null, "all") }} />
          )}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
          {/* Left: the work */}
          <section aria-label={`${current.student.name}'s work`} className="flex min-w-0 flex-col gap-3">
            {current.files.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {current.files.length > 1 && (
                  <div role="tablist" aria-label="Files" className="flex flex-wrap gap-1.5">
                    {current.files.map((f) => (
                      <button key={f.id} role="tab" type="button" aria-selected={f.id === fileId} onClick={() => setFileId(f.id)} className={cn("min-h-9 rounded-full border px-3 text-sm", f.id === fileId ? "border-primary bg-accent font-semibold" : "border-border bg-card")}>
                        {f.filename}
                      </button>
                    ))}
                  </div>
                )}
                {file && actions.markedHref && canMark(file) && (
                  <Button variant="secondary" size="sm" className="ml-auto min-h-11 sm:min-h-9" disabled={exporting} onClick={() => void downloadMarked(actions.markedHref!(file.id))}>
                    <DownloadIcon aria-hidden="true" /> {exporting ? "Making the copy…" : "Download marked copy"}
                  </Button>
                )}
                <div role="toolbar" aria-label="Marking tools" className={cn("flex items-center gap-1 rounded-full border border-border bg-card p-1 shadow-card", !(file && actions.markedHref && canMark(file)) && "ml-auto")}>
                  {([
                    ["none", "Look", MousePointer2Icon],
                    ["pin", "Pin a comment", MapPinIcon],
                    ["highlight", "Highlight a box", HighlighterIcon],
                    ["pen", "Draw", PenLineIcon],
                  ] as const).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={tool === value}
                      disabled={released}
                      onClick={() => setTool(value)}
                      className={cn("inline-flex size-10 items-center justify-center rounded-full transition-colors duration-150 disabled:opacity-40", tool === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}
                    >
                      <Icon className="size-4.5" aria-hidden="true" />
                      <span className="sr-only">{label}</span>
                    </button>
                  ))}
                  <span aria-hidden="true" className="mx-1 h-6 w-px bg-border" />
                  {(["gold", "teal", "rose"] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={color === c}
                      onClick={() => setColor(c)}
                      className={cn("inline-flex size-8 items-center justify-center rounded-full", color === c && "ring-2 ring-ring ring-offset-2 ring-offset-card")}
                    >
                      <span aria-hidden="true" className={cn("size-5 rounded-full", c === "gold" ? "bg-live" : c === "teal" ? "bg-primary" : "bg-destructive")} />
                      <span className="sr-only">{c} marker</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {file ? (
              <div className="h-[70dvh] min-h-[28rem] lg:h-[calc(100dvh-17rem)]">
                <FileViewer
                  key={file.id}
                  fileId={file.id}
                  title={file.filename}
                  overlay={(page) => (
                    <AnnotationLayer
                      page={page}
                      annotations={current.annotations.filter((a) => a.fileId === file.id && a.page === page)}
                      numbering={numbering}
                      tool={tool}
                      color={color}
                      editable={!released}
                      onCreate={(input) => run(() => actions.addAnnotation(current.id, { ...input, fileId: file.id }))}
                      onDelete={(id) => void run(() => actions.deleteAnnotation(current.id, id), "Mark removed")}
                    />
                  )}
                />
              </div>
            ) : null}

            {current.link && (
              <Card className="gap-2">
                <h2 className="text-sm font-semibold text-muted-foreground">Google Docs link</h2>
                <SharedLink href={current.link} label="Open the document" />
              </Card>
            )}
            {/* Typed notes: no longer collected, but work handed in with them still shows them. */}
            {current.answer && (
              <Card>
                <h2 className="text-sm font-semibold text-muted-foreground">Typed notes</h2>
                <p className="text-lg whitespace-pre-wrap">{current.answer}</p>
              </Card>
            )}
            {!current.answer && !current.link && !current.files.length && (
              <Card>
                <p className="text-muted-foreground">Nothing was attached to this work.</p>
              </Card>
            )}
            <details className="rounded-lg border border-border bg-card p-4">
              <summary className="cursor-pointer text-sm font-semibold">Task instructions</summary>
              <TaskInstructions body={data.task.body} className="mt-2 text-base" />
            </details>

          </section>

          {/* Right: decide, score, talk */}
          <aside className="flex flex-col gap-4" aria-label="Feedback">
            <Card className="gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{current.student.name}</h2>
                <Badge tone={STATUS_TONE[current.status]}>{STAFF_STATUS_LABEL[current.status]}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">Handed in {dateFmt.format(new Date(current.submittedAt))}</p>
              {released ? (
                <p className="rounded-md bg-muted px-3 py-2 text-sm">
                  Returned {current.releasedAt ? dateFmt.format(new Date(current.releasedAt)) : ""}.{" "}
                  {current.feedbackViewedAt ? `Opened by the student ${dateFmt.format(new Date(current.feedbackViewedAt))}.` : "Not opened yet."}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" className="min-h-11" variant={current.status === "REVIEWED" ? "default" : "secondary"} disabled={busy} onClick={() => void run(() => actions.setState(current.id, "complete"), "Marked as reviewed", "REVIEWED")}>
                    <CheckCheckIcon aria-hidden="true" /> Reviewed
                  </Button>
                  <Button size="sm" className="min-h-11" variant={current.status === "RETURNED_FOR_REVISION" ? "default" : "secondary"} disabled={busy} onClick={() => void run(() => actions.setState(current.id, "revise"), "Marked: needs another try", "RETURNED_FOR_REVISION")}>
                    <RotateCcwIcon aria-hidden="true" /> Needs another try
                  </Button>
                  {decided && (
                    <Button size="sm" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void run(() => actions.setState(current.id, "reopen"))}>
                      <UndoIcon aria-hidden="true" /> Undo
                    </Button>
                  )}
                </div>
              )}
              {decided && <p className="text-sm text-muted-foreground">Ready to return. Use “Return to students” to send feedback to everyone at once.</p>}
            </Card>

            <Card className="gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">How did it go?</h2>
                {data.rubricChoice && !data.rubricChoice.canChange && <span className="text-sm text-muted-foreground">{rubric.name}</span>}
              </div>
              {data.rubricChoice?.canChange && actions.setRubric && (
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="task-rubric" className="text-sm font-semibold">
                      Rubric for this task
                    </label>
                    <Link href={data.rubricChoice.manageHref} className="inline-flex min-h-9 items-center rounded-sm text-sm font-semibold text-primary hover:underline">
                      Manage rubrics
                    </Link>
                  </div>
                  <select
                    id="task-rubric"
                    value={rubric.id}
                    disabled={busy || released}
                    onChange={(event) => void chooseRubric(event.target.value)}
                    className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-base"
                  >
                    {data.rubricChoice.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name} ({option.levels.length} levels)
                      </option>
                    ))}
                    {!data.rubricChoice.options.some((o) => o.id === rubric.id) && <option value={rubric.id}>{rubric.name}</option>}
                  </select>
                </div>
              )}
              {rescore && !released && (
                <p role="note" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                  This was scored on a different rubric. Choose a level on this one.
                </p>
              )}
              <RubricControl levels={rubric.levels} value={scoreHere} readOnly={released} busy={busy} onChange={(level) => void run(() => actions.score(current.id, level))} />
            </Card>

            <Card className="gap-3">
              <h2 className="text-base font-semibold">Feedback</h2>
              <CommentThread
                comments={current.comments}
                audioHref={actions.audioHref}
                staff
                bank={data.bank}
                onSend={(body, isPrivate) => run(() => actions.addComment(current.id, body, isPrivate), isPrivate ? "Note saved" : undefined)}
                onSaveToBank={async (body) => {
                  const result = await actions.saveToBank(body);
                  if (result.ok) toast.success("Saved to your quick comments");
                  else toast.error(result.error);
                  return result.ok;
                }}
              />
              {!released && <VoiceNoteRecorder onSend={(audio, ms) => run(() => actions.voiceNote(current.id, audio, ms), "Voice note added")} />}
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
