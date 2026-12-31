"use client";

import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, CalendarIcon, EyeIcon, FileTextIcon, NotebookTextIcon, UserRoundIcon, UsersIcon } from "lucide-react";
import type { NotesIndexData, SessionNotesData } from "@/lib/notes/notes";
import { isEmptyDoc } from "@/lib/notes/doc";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { NoteContent } from "@/components/notes/note-content";
import { FileTile } from "@/components/files/file-tile";
import { NOTE_SOURCE, PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";

/* Student notes in Review: read-only. Staff see every class, a teacher sees the
 * classes they teach (lib/notes/policy, enforced on the server before any of
 * this data was loaded). Filters are plain GET links / forms. */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useFormat(timeZone?: string) {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone });
  const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  return { day: (iso: string) => day.format(new Date(iso)), stamp: (iso: string) => stamp.format(new Date(iso)) };
}

export function NotesIndex({
  data,
  staff,
  filters,
  timeZone,
  basePath = "/review/notes",
  reviewHref = "/review",
  sessionHref: hrefFor,
}: {
  data: NotesIndexData;
  staff: boolean;
  filters: { cohort: string | null; student: string | null };
  timeZone?: string;
  basePath?: string;
  reviewHref?: string;
  /** Where a class row links to (the design preview overrides it). */
  sessionHref?: (sessionId: string, studentId: string | null) => string;
}) {
  const fmt = useFormat(timeZone);
  const student = filters.student ? data.students.find((s) => s.id === filters.student) : null;
  const sessionHref = (id: string) => hrefFor ? hrefFor(id, filters.student) : `${basePath}/${encodeURIComponent(id)}${filters.student ? `?student=${encodeURIComponent(filters.student)}` : ""}`;
  const filtered = Boolean(filters.cohort || filters.student);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link href={reviewHref} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Review
        </Link>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Student notes</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          {staff ? "The notes students keep for each class, across every class." : "The notes your students keep for the classes you teach."} Read-only: only the student can change their notes.
        </p>
      </header>

      <section aria-labelledby="notes-classes" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="notes-classes" className="text-xl font-semibold">
            {student ? `Classes with notes from ${student.name}` : "Classes with notes"}
          </h2>
          {(data.cohorts.length > 1 || data.students.length > 0) && (
            <form method="get" action={basePath} className="flex flex-wrap items-end gap-2">
              {data.cohorts.length > 1 && (
                <label className="flex flex-col gap-1 text-sm font-semibold">
                  Class
                  <select name="cohort" defaultValue={filters.cohort ?? ""} className="min-h-11 rounded-md border border-input bg-card px-3 text-base font-normal">
                    <option value="">All classes</option>
                    {data.cohorts.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1 text-sm font-semibold">
                Student
                <select name="student" defaultValue={filters.student ?? ""} className="min-h-11 max-w-64 rounded-md border border-input bg-card px-3 text-base font-normal">
                  <option value="">All students</option>
                  {data.students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" variant="secondary" className="min-h-11">
                Apply
              </Button>
            </form>
          )}
        </div>

        {data.sessions.length ? (
          <ul className="flex flex-col gap-3">
            {data.sessions.map((s) => (
              <li key={s.id}>
                <Link href={sessionHref(s.id)} className="group flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-primary">
                  <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
                    <NotebookTextIcon className="size-5" />
                  </span>
                  <span className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                    <span className="text-base font-semibold">{s.title}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {fmt.day(s.startsAt)} · {s.cohortId}
                      {staff ? ` · ${s.teacher}` : ""}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {!student && (
                      <Badge tone="brand">
                        <UsersIcon aria-hidden="true" /> {plural(s.notes, "student")}
                      </Badge>
                    )}
                    {s.files > 0 && (
                      <Badge tone="outline">
                        <FileTextIcon aria-hidden="true" /> {plural(s.files, "file")}
                      </Badge>
                    )}
                    <span className="text-sm text-muted-foreground">Updated {fmt.stamp(s.lastUpdatedAt)}</span>
                    <span className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary group-hover:underline">
                      Read <ArrowRightIcon className="size-4" aria-hidden="true" />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Card>
            <EmptyState
              illustration="tasks"
              title={filtered ? "No notes for this filter." : "No student notes yet. When students write or upload notes for a class, they appear here."}
              action={filtered ? { label: "Clear filters", href: basePath } : undefined}
            />
          </Card>
        )}
      </section>
    </div>
  );
}

export function SessionNotes({
  data,
  staff,
  studentId,
  timeZone,
  basePath = "/review/notes",
  fileSource = NOTE_SOURCE,
  backHref = basePath,
  studentHref,
}: {
  data: SessionNotesData;
  staff: boolean;
  studentId: string | null;
  timeZone?: string;
  basePath?: string;
  fileSource?: PreviewSource;
  backHref?: string;
  /** Where a student chip links to (null = all students); the design preview overrides it. */
  studentHref?: (studentId: string | null) => string;
}) {
  const fmt = useFormat(timeZone);
  const here = `${basePath}/${encodeURIComponent(data.session.id)}`;
  const chip = (active: boolean) =>
    cn("inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold transition-colors duration-150", active ? "border-primary bg-brand-soft text-accent-foreground" : "border-border bg-card hover:border-primary");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link href={backHref} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Student notes
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">{data.session.cohortId}</Badge>
          <Badge tone="outline">
            <EyeIcon aria-hidden="true" /> Read-only
          </Badge>
        </div>
        <h1 className="max-w-4xl text-[2rem] leading-[1.1] font-semibold tracking-[-0.02em] text-balance sm:text-[2.75rem]">{data.session.title}</h1>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-lg text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarIcon className="size-4" aria-hidden="true" /> {fmt.day(data.session.startsAt)}
          </span>
          {staff && (
            <span className="inline-flex items-center gap-1.5">
              <UserRoundIcon className="size-4" aria-hidden="true" /> {data.session.teacher}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <UsersIcon className="size-4" aria-hidden="true" /> {plural(data.students.length, "student")} with notes
          </span>
        </p>
      </header>

      {data.students.length > 1 && (
        <nav aria-label="Filter by student" className="flex flex-wrap gap-2">
          <Link href={studentHref ? studentHref(null) : here} aria-current={!studentId ? "page" : undefined} className={chip(!studentId)}>
            All students
          </Link>
          {data.students.map((s) => (
            <Link key={s.id} href={studentHref ? studentHref(s.id) : `${here}?student=${encodeURIComponent(s.id)}`} aria-current={studentId === s.id ? "page" : undefined} className={chip(studentId === s.id)}>
              {s.name}
            </Link>
          ))}
        </nav>
      )}

      {data.notes.length ? (
        <PreviewSourceProvider value={fileSource}>
          <ul className="flex flex-col gap-4">
            {data.notes.map((n) => (
              <li key={n.id} id={`student-${n.studentId}`} className="scroll-mt-24">
                <Card className="gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="flex items-center gap-3 text-xl font-semibold">
                      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
                        <UserRoundIcon className="size-5" />
                      </span>
                      {n.studentName}
                    </h2>
                    <span className="text-sm text-muted-foreground">
                      Updated <time dateTime={n.updatedAt}>{fmt.stamp(n.updatedAt)}</time>
                    </span>
                  </div>
                  {!isEmptyDoc(n.doc) ? <NoteContent doc={n.doc} className="rounded-md bg-muted p-4 text-base" /> : <p className="text-base text-muted-foreground">No written notes, only files.</p>}
                  {n.files.length > 0 && (
                    <ul className="grid gap-3 sm:grid-cols-2" aria-label={`${n.studentName}'s note files`}>
                      {n.files.map((f) => (
                        <li key={f.id}>
                          <FileTile id={f.id} title={f.fileName} filename={f.fileName} contentType={f.contentType} sizeBytes={f.sizeBytes} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        </PreviewSourceProvider>
      ) : (
        <Card>
          <EmptyState illustration="tasks" title="No notes from this student for this class." action={{ label: "Show all students", href: studentHref ? studentHref(null) : here }} />
        </Card>
      )}
    </div>
  );
}
