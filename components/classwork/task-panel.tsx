"use client";

import * as React from "react";
import { CalendarClockIcon, CameraIcon, LockIcon, PartyPopperIcon, RotateCcwIcon, SendIcon } from "lucide-react";
import type { StudentTaskData } from "@/lib/classwork/student-task";
import type { ReviewSubmission } from "@/lib/classwork/review";
import { TASK_TYPE_LABEL } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusChip } from "@/components/app/status-chip";
import { FileTile } from "@/components/files/file-tile";
import { PreviewSourceProvider, SUBMISSION_SOURCE, type PreviewSource } from "@/components/files/preview-source";
import { TaskInstructions } from "./task-instructions";
import { DirectUpload } from "@/components/sirah/uploads/direct-upload";
import { AnnotationLayer } from "./annotation-layer";
import { CommentThread } from "./comment-thread";
import { RubricControl } from "./rubric-control";

/* The student's task (Part B): instructions, then hand in typed notes and/or a
 * photo, PDF or document, then see released feedback. Everything shown was
 * already filtered on the server: own work only, feedback only once released. */

export type SubmitState = { error?: string; submittedAt?: string };
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export type TaskPanelActions = {
  submit: (state: SubmitState, form: FormData) => Promise<SubmitState>;
  reply: (submissionId: string, body: string) => Promise<Result<ReviewSubmission>>;
  audioHref: (commentId: string) => string;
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
        {task.resources.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-muted-foreground">You will need</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {task.resources.map((r) => (
                <li key={r.id}>
                  {r.kind === "FILE" || r.fileHref ? (
                    <FileTile id={r.id} title={r.title} filename={r.fileName} contentType={r.contentType} sizeBytes={r.sizeBytes} />
                  ) : (
                    <a href={r.href} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center rounded-lg border border-border bg-card px-4 font-semibold text-primary hover:underline">
                      {r.title}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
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

      {submission && (submission.files.length > 0 || submission.answer) && (
        <Card className="gap-3">
          <h3 className="text-base font-semibold">What you handed in</h3>
          {submission.answer && <p className="rounded-md bg-muted p-3 text-base whitespace-pre-wrap">{submission.answer}</p>}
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
                    </li>
                  );
                })}
              </ul>
            </PreviewSourceProvider>
          )}
        </Card>
      )}

      {data.maySubmit ? (
        <Card>
          <h3 className="text-xl font-semibold">{submission ? "Update your work" : "Hand in your work"}</h3>
          <p className="text-base text-muted-foreground">Take a photo of your page, attach a PDF or document, or type your notes. You can do both.</p>
          {state.error && (
            <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-base text-warning">
              {state.error}
            </p>
          )}
          {state.submittedAt && (
            <p role="status" className="rounded-md bg-success-soft px-3 py-2 text-base text-success">
              Handed in. Your teacher will take a look soon.
            </p>
          )}
          <form action={submit} className="flex flex-col gap-4" aria-busy={pending}>
            <input type="hidden" name="taskId" value={task.id} />
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              Your notes <span className="font-normal text-muted-foreground">(optional if you attach a file)</span>
              <textarea name="answer" defaultValue={submission?.answer ?? ""} maxLength={50000} rows={6} className="rounded-md border border-input bg-background p-3 text-lg font-normal" />
            </label>
            {uploadEnabled ? (
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-2 text-base font-semibold">
                  <CameraIcon className="size-5 text-primary" aria-hidden="true" /> Photo, PDF or document
                </span>
                <DirectUpload key={state.submittedAt || "initial"} purpose="task" scope={task.id} name="attachmentToken" multiple />
              </div>
            ) : (
              <div className="flex min-h-24 items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border text-base text-muted-foreground">
                <CameraIcon className="size-5" aria-hidden="true" /> Tap to add a photo, PDF or document
              </div>
            )}
            <Button type="submit" size="lg" disabled={pending} className="self-start">
              <SendIcon aria-hidden="true" /> {pending ? "Handing in…" : submission ? "Hand in again" : "Hand in"}
            </Button>
          </form>
        </Card>
      ) : submission && !released ? (
        <Card className="flex-row items-center gap-3">
          <LockIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="text-base text-muted-foreground">Your teacher is looking at this work now. If they send it back, you can change it here.</p>
        </Card>
      ) : null}
    </div>
  );
}
