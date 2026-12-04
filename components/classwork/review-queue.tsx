import Link from "next/link";
import { ArrowRightIcon, ClockIcon, InboxIcon, ListChecksIcon, NotebookTextIcon, SendIcon, UserRoundIcon } from "lucide-react";
import type { QueueData } from "@/lib/classwork/queue";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { StatTile } from "@/components/app/today/parts";

/* The Review Queue (Part C). Staff see every class with per-teacher counts and
 * the age of the oldest unreviewed submission; a teacher sees their own classes.
 * Filters are plain GET links / forms, so the page works without JavaScript. */

export function waitingFor(iso: string | null, now: Date) {
  if (!iso) return "—";
  const hours = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 3_600_000));
  if (hours < 1) return "under an hour";
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

const urgent = (iso: string | null, now: Date) => Boolean(iso && now.getTime() - new Date(iso).getTime() > 3 * 24 * 3_600_000);

export function ReviewQueue({ data, staff, filters, now, basePath = "/review", rubricsHref = "/review/rubrics", notesHref = "/review/notes", taskHref = (id: string) => `/review/tasks/${encodeURIComponent(id)}?filter=unreviewed` }: {
  data: QueueData;
  staff: boolean;
  filters: { cohort: string | null; teacher: string | null };
  now: Date;
  basePath?: string;
  rubricsHref?: string;
  /** Students' own class notes, read-only (lib/notes). */
  notesHref?: string;
  taskHref?: (taskId: string) => string;
}) {
  const filterHref = (patch: Partial<typeof filters>) => {
    const next = { ...filters, ...patch };
    const q = new URLSearchParams();
    if (next.cohort) q.set("cohort", next.cohort);
    if (next.teacher) q.set("teacher", next.teacher);
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Review</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">
            {staff ? "Work waiting across every class, oldest first." : "Work from your classes waiting for you, oldest first."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link href={notesHref}>
              <NotebookTextIcon aria-hidden="true" /> Student notes
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href={rubricsHref}>
              <ListChecksIcon aria-hidden="true" /> Rubrics
            </Link>
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatTile label="To review" value={data.totals.unreviewed} hint={data.totals.unreviewed ? "Handed in, waiting for a teacher" : "Nothing waiting"} icon={<InboxIcon aria-hidden="true" />} emphasis={data.totals.unreviewed > 0 && urgent(data.totals.oldestUnreviewedAt, now)} />
        <StatTile label="Ready to return" value={data.totals.ready} hint="Reviewed, not yet sent back" icon={<SendIcon aria-hidden="true" />} />
        <div className="col-span-2 flex flex-col gap-1.5 rounded-lg border border-border bg-card p-5 shadow-card lg:col-span-1">
          <span className="flex items-center justify-between gap-2 text-sm font-semibold text-muted-foreground">
            Oldest waiting
            <span className="flex size-9 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
              <ClockIcon className="size-4.5" aria-hidden="true" />
            </span>
          </span>
          <span className={cn("text-4xl font-semibold tracking-tight", urgent(data.totals.oldestUnreviewedAt, now) && "text-warning")}>{waitingFor(data.totals.oldestUnreviewedAt, now)}</span>
          <span className="text-sm text-muted-foreground">{data.totals.oldestUnreviewedAt ? "Since the oldest unreviewed hand-in" : "Nothing waiting for review"}</span>
        </div>
      </div>

      {staff && data.teachers.length > 0 && (
        <section aria-labelledby="by-teacher">
          <h2 id="by-teacher" className="mb-3 text-xl font-semibold">
            By teacher
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.teachers.map((t) => (
              <li key={t.key}>
                <Link
                  href={filterHref({ teacher: filters.teacher === t.key ? null : t.key })}
                  aria-current={filters.teacher === t.key ? "true" : undefined}
                  className={cn("flex items-center gap-3 rounded-lg border bg-card p-4 shadow-card transition-colors duration-150 hover:border-primary", filters.teacher === t.key ? "border-primary" : "border-border")}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
                    <UserRoundIcon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">{t.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {t.unreviewed} to review · {t.ready} to return
                    </span>
                  </span>
                  <span className={cn("shrink-0 text-right text-sm", urgent(t.oldestUnreviewedAt, now) ? "font-semibold text-warning" : "text-muted-foreground")}>
                    {t.oldestUnreviewedAt ? (
                      <>
                        oldest
                        <br />
                        {waitingFor(t.oldestUnreviewedAt, now)}
                      </>
                    ) : (
                      "clear"
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="queue-tasks">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h2 id="queue-tasks" className="text-xl font-semibold">
            Tasks with work waiting
          </h2>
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
            {staff && (
              <label className="flex flex-col gap-1 text-sm font-semibold">
                Teacher
                <select name="teacher" defaultValue={filters.teacher ?? ""} className="min-h-11 rounded-md border border-input bg-card px-3 text-base font-normal">
                  <option value="">All teachers</option>
                  {data.teachers.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(staff || data.cohorts.length > 1) && (
              <Button type="submit" variant="secondary" className="min-h-11">
                Apply
              </Button>
            )}
          </form>
        </div>

        {data.tasks.length ? (
          <ul className="flex flex-col gap-3">
            {data.tasks.map((t) => (
              <li key={t.taskId}>
                <Link href={taskHref(t.taskId)} className="group flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-4 shadow-card transition-colors duration-150 hover:border-primary">
                  <span className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                    <span className="text-base font-semibold">{t.title}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {t.className}
                      {staff ? ` · ${t.teacher}` : ""}
                      {t.cohort ? ` · ${t.cohort}` : ""}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {t.unreviewed > 0 && <Badge tone="brand">{t.unreviewed} to review</Badge>}
                    {t.ready > 0 && <Badge tone="success">{t.ready} ready to return</Badge>}
                    {t.oldestUnreviewedAt && (
                      <Badge tone={urgent(t.oldestUnreviewedAt, now) ? "warning" : "outline"}>
                        <ClockIcon aria-hidden="true" /> {waitingFor(t.oldestUnreviewedAt, now)}
                      </Badge>
                    )}
                    <span className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary group-hover:underline">
                      Review <ArrowRightIcon className="size-4" aria-hidden="true" />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Card>
            <EmptyState illustration="tasks" title={filters.cohort || filters.teacher ? "Nothing waiting for this filter." : "Nothing is waiting to be reviewed. New hand-ins will appear here."} action={filters.cohort || filters.teacher ? { label: "Clear filters", href: basePath } : undefined} />
          </Card>
        )}
      </section>
    </div>
  );
}
