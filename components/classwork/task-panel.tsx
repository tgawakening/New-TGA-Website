"use client";

import * as React from "react";
import { CalendarClockIcon, CameraIcon, DownloadIcon, InfoIcon, LinkIcon, LockIcon, PartyPopperIcon, RotateCcwIcon, SendIcon } from "lucide-react";
import type { StudentTaskData } from "@/lib/classwork/student-task";
import type { ReviewSubmission } from "@/lib/classwork/review";
import { TASK_TYPE_LABEL } from "@/lib/classwork/status";
import { checkHandinLink, HANDIN_LINK_MAX } from "@/lib/classwork/handin-link";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusChip } from "@/components/app/status-chip";
import { FileTile } from "@/components/files/file-tile";
import { PreviewSourceProvider, SUBMISSION_SOURCE, type PreviewSource } from "@/components/files/preview-source";
import { TaskInstructions } from "./task-instructions";
import { SharedLink } from "./shared-link";
import { TaskResources } from "./task-resources";
import { DirectUpload } from "@/components/sirah/uploads/direct-upload";
import { AnnotationLayer } from "./annotation-layer";
import { CommentThread } from "./comment-thread";
import { RubricControl } from "./rubric-control";

/* The student's task (Part B): instructions, then hand in work as uploaded
 * files (photo, PDF or document) and/or a shared Google Docs link, then see
 * released feedback. Typed notes are no longer collected; notes handed in
 * before still show under "What you handed in". Everything shown was already
 * filtered on the server: own work only, feedback only once released. */

export type SubmitState = { error?: string; submittedAt?: string };
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export type TaskPanelActions = {
  submit: (state: SubmitState, form: FormData) => Promise<SubmitState>;
  reply: (submissionId: string, body: string) => Promise<Result<ReviewSubmission>>;
  audioHref: (commentId: string) => string;
  /** "Download marked copy" for a file that has released marks on it. */
  markedHref?: (fileId: string) => string;
};

const dueFmt = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

export function TaskPanel({ data, actions, fileSource = SUBMISSION_SOURCE, uploadEnabled = true }: { data: StudentTaskData; actions: TaskPanelActions; fileSource?: PreviewSource; uploadEnabled?: boolean }) {
  const [state, submit, pending] = React.useActionState(actions.submit, {});
  const [submission, setSubmission] = React.useState(data.submission);
  React.useEffect(() => setSubmission(data.submission), [data.submission]);
  const { task } = data;
  const released = data.chip === "reviewed" || data.chip === "needs_another_try";
  const overdue = task.dueAt && new Date(task.dueAt) < new Date() && data.chip === "not_started";

  return (
    <div className="flex flex-col gap-5 text-lg">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {task.type && <Badge tone="brand">{TASK_TYPE_LABEL[task.type]}</Badge>}
            {task.dueAt && (
              <Badge tone={overdue ? "warning" : "outline"}>
                <CalendarClockIcon aria-hidden="true" /> Due {dueFmt.format(new Date(task.dueAt))}
              </Badge>
            )}
          </div>
          <StatusChip status={data.chip} />
        </div>
        <h2 className="text-2xl leading-tight font-semibold text-balance">{task.title}</h2>
        <TaskInstructions body={task.body} className="text-lg leading-relaxed" />
        <TaskResources resources={task.resources} />
      </Card>

      {released && submission && (
        <Card className={cn("gap-4", data.chip === "needs_another_try" ? "border-warning/50" : "border-success/40")}>
          <div className="flex items-start gap-3">
            <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-full", data.chip === "reviewed" ? "bg-gold-soft text-gold" : "bg-warning-soft text-warning")} aria-hidden="true">
              {data.chip === "reviewed" ? <PartyPopperIcon className="size-5" /> : <RotateCcwIcon className="size-5" />}
            </span>
            <div>
              <h3 className="text-xl font-semibold">{data.chip === "reviewed" ? "Your teacher has looked at your work" : "Your teacher would like you to have another try"}</h3>
              <p className="text-base text-muted-foreground">{data.chip === "reviewed" ? "Read their feedback below. Well done for handing it in!" : "Read the feedback, then update your work and hand it in again below."}</p>
            </div>
          </div>
          {data.rubric && submission.score != null && <RubricControl levels={data.rubric} value={submission.score} readOnly />}
          <section aria-labelledby="thread-title" className="flex flex-col gap-2">
            <h3 id="thread-title" className="text-base font-semibold">
              Messages with your teacher
            </h3>
            <CommentThread
              comments={submission.comments}
              audioHref={actions.audioHref}
              staff={false}
              onSend={async (body) => {
                const result = await actions.reply(submission.id, body);
                if (result.ok) setSubmission(result.data);
                return result.ok;
              }}
            />
          </section>
        </Card>
      )}

      {submission && (submission.files.length > 0 || submission.answer || submission.link) && (
        <Card className="gap-3">
          <h3 className="text-base font-semibold">What you handed in</h3>
          {submission.answer && <p className="rounded-md bg-muted p-3 text-base whitespace-pre-wrap">{submission.answer}</p>}
          {submission.link && <SharedLink href={submission.link} label="Open your Google Doc" />}
          {submission.files.length > 0 && (
            <PreviewSourceProvider value={fileSource}>
              <ul className="grid gap-2 sm:grid-cols-2">
                {submission.files.map((f) => {
                  const marks = submission.annotations.filter((a) => a.fileId === f.id);
                  const numbering = new Map(marks.filter((a) => a.type === "pin" || a.type === "text").map((a, i) => [a.id, i + 1]));
                  return (
                    <li key={f.id}>
                      <FileTile
                        id={f.id}
                        title={f.filename}
                        filename={f.filename}
                        contentType={f.contentType}
                        sizeBytes={f.sizeBytes}
                        detail={marks.length ? `${marks.length} ${marks.length === 1 ? "mark" : "marks"} from your teacher` : null}
                        overlay={marks.length ? (page) => <AnnotationLayer page={page} annotations={marks.filter((a) => a.page === page)} numbering={numbering} /> : undefined}
                      />
                      {marks.length > 0 && actions.markedHref && (
                        <a href={actions.markedHref(f.id)} className="mt-1.5 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-primary hover:underline">
                          <DownloadIcon className="size-4" aria-hidden="true" /> Download marked copy
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </PreviewSourceProvider>
          )}
        </Card>
      )}

      {data.maySubmit ? (
        <HandInForm
          taskId={task.id}
          state={state}
          submit={submit}
          pending={pending}
          resubmit={Boolean(submission)}
          initialLink={submission?.link ?? ""}
          keptFiles={submission?.files.length ?? 0}
          uploadEnabled={uploadEnabled}
        />
      ) : submission && !released ? (
        <Card className="flex-row items-center gap-3">
          <LockIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="text-base text-muted-foreground">Your teacher is looking at this work now. If they send it back, you can change it here.</p>
        </Card>
      ) : null}
    </div>
  );
}

/** Hand in: upload files and/or paste a Google Docs link (at least one). The
 * server checks the same rule (lib/lms/tasks submitTask). */
function HandInForm({
  taskId,
  state,
  submit,
  pending,
  resubmit,
  initialLink,
  keptFiles,
  uploadEnabled,
}: {
  taskId: string;
  state: SubmitState;
  submit: (form: FormData) => void;
  pending: boolean;
  resubmit: boolean;
  initialLink: string;
  keptFiles: number;
  uploadEnabled: boolean;
}) {
  const [link, setLink] = React.useState(initialLink);
  const [touched, setTouched] = React.useState(false);
  const [hasFiles, setHasFiles] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (state.submittedAt) setProblem(null);
  }, [state.submittedAt]);
  const checked = checkHandinLink(link);
  const linkError = touched && !checked.ok ? checked.error : null;
  const notGoogle = checked.ok && checked.link && !checked.google;
  const linkId = `handin-link-${taskId}`;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (!checked.ok) {
      event.preventDefault();
      setTouched(true);
      setProblem(checked.error);
      return;
    }
    if (!checked.link && !hasFiles && keptFiles === 0) {
      event.preventDefault();
      setProblem("Add a file or paste a Google Docs link to hand in your work.");
      return;
    }
    setProblem(null);
  }

  return (
    <Card>
      <h3 className="text-xl font-semibold">{resubmit ? "Update your work" : "Hand in your work"}</h3>
      <p className="text-base text-muted-foreground">Upload your work as a photo, PDF or document, or share a Google Doc. You can do both.</p>
      {(problem || state.error) && (
        <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-base text-warning">
          {problem || state.error}
        </p>
      )}
      {state.submittedAt && !problem && (
        <p role="status" className="rounded-md bg-success-soft px-3 py-2 text-base text-success">
          Handed in. Your teacher will take a look soon.
        </p>
      )}
      <form action={submit} onSubmit={onSubmit} className="flex flex-col gap-5" aria-busy={pending} noValidate>
        <input type="hidden" name="taskId" value={taskId} />

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 flex items-center gap-2 text-base font-semibold">
            <CameraIcon className="size-5 text-primary" aria-hidden="true" /> Upload documents
          </legend>
          {keptFiles > 0 && (
            <p className="text-sm text-muted-foreground">
              Your {keptFiles === 1 ? "file is" : `${keptFiles} files are`} kept. Add more here if you need to.
            </p>
          )}
          {uploadEnabled ? (
            <DirectUpload key={state.submittedAt || "initial"} purpose="task" scope={taskId} name="attachmentToken" multiple preview onChosenChange={setHasFiles} />
          ) : (
            <div className="flex min-h-24 items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border text-base text-muted-foreground">
              <CameraIcon className="size-5" aria-hidden="true" /> Drag files here, or choose files
            </div>
          )}
        </fieldset>

        <div className="flex items-center gap-3 text-sm font-semibold text-muted-foreground" aria-hidden="true">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <label htmlFor={linkId} className="flex items-center gap-2 text-base font-semibold">
            <LinkIcon className="size-5 text-primary" aria-hidden="true" /> Paste a Google Docs link
          </label>
          <input
            id={linkId}
            name="link"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            maxLength={HANDIN_LINK_MAX}
            placeholder="https://docs.google.com/document/d/…"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            onBlur={() => setTouched(true)}
            aria-invalid={linkError ? true : undefined}
            aria-describedby={`${linkId}-share${linkError ? ` ${linkId}-error` : ""}`}
            className={cn("min-h-12 rounded-md border bg-background px-3 text-lg", linkError ? "border-warning" : "border-input")}
          />
          {linkError && (
            <p id={`${linkId}-error`} className="text-sm font-semibold text-warning">
              {linkError}
            </p>
          )}
          {notGoogle && !linkError && <p className="text-sm text-muted-foreground">This is not a Google Docs or Drive link. Check it is the right one, and that your teacher can open it.</p>}
          <p id={`${linkId}-share`} className="flex gap-2 rounded-md bg-muted px-3 py-2 text-sm text-foreground">
            <InfoIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span>
              In Google Docs, press <strong>Share</strong>, then under General access choose <strong>Anyone with the link</strong> and <strong>Viewer</strong>. If you do not, your teacher cannot open it.
            </span>
          </p>
        </div>

        <Button type="submit" size="lg" disabled={pending} className="self-start">
          <SendIcon aria-hidden="true" /> {pending ? "Handing in…" : resubmit ? "Hand in again" : "Hand in"}
        </Button>
      </form>
    </Card>
  );
}
