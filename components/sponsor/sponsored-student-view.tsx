"use client";

import Link from "next/link";
import { ArrowLeftIcon, BookOpenCheckIcon, ChevronRightIcon, CircleCheckBigIcon, PartyPopperIcon, PlayCircleIcon, RotateCcwIcon, VideoIcon } from "lucide-react";
import type { SponsoredStudentDetail } from "@/lib/sponsor/dashboard";
import { TASK_TYPE_LABEL } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { StatusChip } from "@/components/app/status-chip";
import { FileTile } from "@/components/files/file-tile";
import { PreviewSourceProvider, SPONSOR_SOURCE, type PreviewSource } from "@/components/files/preview-source";
import { AnnotationLayer } from "@/components/classwork/annotation-layer";
import { CommentThread } from "@/components/classwork/comment-thread";
import { RubricControl } from "@/components/classwork/rubric-control";
import { SharedLink } from "@/components/classwork/shared-link";
import { initials } from "@/components/majlis/initials";
import { TaskBar } from "./sponsored-student-card";

/* One sponsored student, read-only: progress, their tasks, and for an opened
 * task, the files they handed in (in the shared viewer, no annotation tools,
 * no download) with the feedback their teacher RETURNED to them. Nothing
 * unreleased or staff-private ever reaches this page (filtered on the server). */

const dueFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });

export function SponsoredStudentView({ data, basePath, fileSource = SPONSOR_SOURCE, audioBase = "/api/sponsor/comments" }: { data: SponsoredStudentDetail; basePath: string; fileSource?: PreviewSource; audioBase?: string }) {
  const self = `${basePath}/students/${data.id}`;
  const focus = data.focus;
  const released = focus && (focus.task.chip === "reviewed" || focus.task.chip === "needs_another_try");

  return (
    <div className="flex flex-col gap-6 text-lg">
      <Link href={basePath} className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline">
        <ArrowLeftIcon className="size-4" aria-hidden="true" /> Your students
      </Link>

      <div className="flex flex-wrap items-center gap-4">
        <span aria-hidden="true" className="flex size-16 items-center justify-center rounded-full bg-gold-soft text-xl font-semibold text-gold">
          {initials(data.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">{data.name}</h1>
          <p className="text-base text-muted-foreground">
            {data.enrolled ? `Enrolled${data.cohort ? ` in ${data.cohort}` : ""}` : "Not currently enrolled"} · sponsored since {dateFmt.format(new Date(data.since))}
          </p>
        </div>
        <Badge tone="outline">Read-only</Badge>
      </div>

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { icon: BookOpenCheckIcon, label: "Lessons completed", value: `${data.lessons.done}`, of: `of ${data.lessons.total}` },
          { icon: VideoIcon, label: "Live classes attended", value: `${data.classes.attended}`, of: `of ${data.classes.held}` },
          { icon: PlayCircleIcon, label: "Recordings watched", value: `${data.recordings.watched}`, of: "" },
          { icon: CircleCheckBigIcon, label: "Tasks handed in", value: `${data.tasks.total - data.tasks.notStarted}`, of: `of ${data.tasks.total}` },
        ].map((s) => (
          <div key={s.label} className="flex flex-col gap-1 rounded-lg border border-border bg-card p-4 shadow-card">
            <dt className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
              <s.icon className="size-4" aria-hidden="true" /> {s.label}
            </dt>
            <dd className="text-3xl font-semibold tabular-nums">
              {s.value} <span className="text-base font-normal text-muted-foreground">{s.of}</span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className="gap-3 self-start">
          <h2 className="text-xl font-semibold">Tasks</h2>
          <TaskBar tasks={data.tasks} />
          {data.tasks_.length ? (
            <ul className="-mx-2 flex flex-col">
              {data.tasks_.map((t) => {
                const active = focus?.task.id === t.id;
                const open = t.chip !== "not_started";
                const row = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-base font-semibold">{t.title}</span>
                      <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <StatusChip status={t.chip} />
                        {t.type && <span>{TASK_TYPE_LABEL[t.type]}</span>}
                        {t.dueAt && <span>Due {dueFmt.format(new Date(t.dueAt))}</span>}
                      </span>
                    </span>
                    {open && <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  </>
                );
                return (
                  <li key={t.id}>
                    {open ? (
                      <Link href={`${self}?task=${t.id}`} aria-current={active ? "page" : undefined} scroll={false} className={cn("flex min-h-16 items-center gap-2 rounded-lg px-2 py-2", active ? "bg-accent" : "hover:bg-accent/60")}>
                        {row}
                      </Link>
                    ) : (
                      <div className="flex min-h-16 items-center gap-2 px-2 py-2 opacity-80">{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No tasks have been set for this class yet.</p>
          )}
        </Card>

        {focus ? (
          <div className="flex flex-col gap-5">
            <Card className="gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-semibold">{focus.task.title}</h2>
                <StatusChip status={focus.task.chip} />
              </div>
              <p className="text-sm text-muted-foreground">Handed in {dateFmt.format(new Date(focus.submission.submittedAt))}</p>
              {focus.submission.answer && <p className="rounded-md bg-muted p-3 text-base whitespace-pre-wrap">{focus.submission.answer}</p>}
              {focus.submission.link && <SharedLink href={focus.submission.link} label="Open the Google Doc" />}
              {focus.submission.files.length > 0 ? (
                <PreviewSourceProvider value={fileSource}>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {focus.submission.files.map((f) => {
                      const marks = focus.submission.annotations.filter((a) => a.fileId === f.id);
                      const numbering = new Map(marks.filter((a) => a.type === "pin" || a.type === "text").map((a, i) => [a.id, i + 1]));
                      return (
                        <li key={f.id}>
                          <FileTile
                            id={f.id}
                            title={f.filename}
                            filename={f.filename}
                            contentType={f.contentType}
                            sizeBytes={f.sizeBytes}
                            detail={marks.length ? `${marks.length} ${marks.length === 1 ? "mark" : "marks"} from the teacher` : null}
                            overlay={marks.length ? (page) => <AnnotationLayer page={page} annotations={marks.filter((a) => a.page === page)} numbering={numbering} /> : undefined}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </PreviewSourceProvider>
              ) : (
                !focus.submission.answer && !focus.submission.link && <p className="text-sm text-muted-foreground">No files were attached.</p>
              )}
            </Card>

            {released ? (
              <Card className={cn("gap-4", focus.task.chip === "needs_another_try" ? "border-warning/50" : "border-success/40")}>
                <div className="flex items-start gap-3">
                  <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-full", focus.task.chip === "reviewed" ? "bg-gold-soft text-gold" : "bg-warning-soft text-warning")} aria-hidden="true">
                    {focus.task.chip === "reviewed" ? <PartyPopperIcon className="size-5" /> : <RotateCcwIcon className="size-5" />}
                  </span>
                  <div>
                    <h3 className="text-xl font-semibold">{focus.task.chip === "reviewed" ? "Feedback returned" : "Returned for another try"}</h3>
                    <p className="text-base text-muted-foreground">What their teacher sent back to {data.name.split(" ")[0]}.</p>
                  </div>
                </div>
                {focus.rubric && focus.submission.score != null && <RubricControl levels={focus.rubric} value={focus.submission.score} readOnly />}
                <CommentThread comments={focus.submission.comments} audioHref={(id) => `${audioBase}/${encodeURIComponent(id)}/audio`} staff={false} onSend={async () => false} readOnly />
              </Card>
            ) : (
              <Card className="flex-row items-center gap-3">
                <span className="size-2.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                <p className="text-base text-muted-foreground">Their teacher hasn’t returned feedback on this yet. It will appear here once they do.</p>
              </Card>
            )}
          </div>
        ) : (
          <Card className="justify-center">
            <EmptyState illustration="tasks" title={data.tasks_.some((t) => t.chip !== "not_started") ? "Choose a task to see the work they handed in and the feedback they got back." : "When they hand in work, you'll be able to see it here."} />
          </Card>
        )}
      </div>
    </div>
  );
}
