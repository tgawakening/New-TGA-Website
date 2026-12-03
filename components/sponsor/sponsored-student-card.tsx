import Link from "next/link";
import { ArrowRightIcon, BookOpenCheckIcon, CircleCheckBigIcon, PlayCircleIcon, VideoIcon } from "lucide-react";
import type { SponsoredStudentSummary } from "@/lib/sponsor/dashboard";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { initials } from "@/components/majlis/initials";

/* One sponsored student at a glance: enrolment, lessons, classes attended,
 * recordings watched and how their tasks stand. Read-only. */

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

function Stat({ icon: Icon, label, value, detail }: { icon: typeof VideoIcon; label: string; value: string; detail?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-background p-3">
      <dt className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground sm:text-sm">
        <Icon className="hidden size-4 sm:block" aria-hidden="true" /> {label}
      </dt>
      <dd className="text-2xl font-semibold tabular-nums">
        {value}
        {detail && <span className="ml-1 text-sm font-normal text-muted-foreground">{detail}</span>}
      </dd>
    </div>
  );
}

export function TaskBar({ tasks }: { tasks: SponsoredStudentSummary["tasks"] }) {
  const parts = [
    { key: "reviewed", n: tasks.reviewed, label: "Reviewed", cls: "bg-success" },
    { key: "submitted", n: tasks.submitted, label: "Handed in", cls: "bg-primary" },
    { key: "again", n: tasks.needsAnotherTry, label: "Another try", cls: "bg-warning" },
    { key: "todo", n: tasks.notStarted, label: "Not started", cls: "bg-muted-foreground/30" },
  ];
  if (!tasks.total) return <p className="text-sm text-muted-foreground">No tasks set yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={parts.map((p) => `${p.n} ${p.label.toLowerCase()}`).join(", ")}>
        {parts.map((p) => (p.n ? <span key={p.key} className={p.cls} style={{ width: `${(p.n / tasks.total) * 100}%` }} /> : null))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`size-2.5 rounded-full ${p.cls}`} />
            {p.label} <span className="font-semibold text-foreground tabular-nums">{p.n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SponsoredStudentCard({ student, href }: { student: SponsoredStudentSummary; href: string }) {
  return (
    <Card className="relative gap-5">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-gold-soft text-base font-semibold text-gold">
          {initials(student.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-xl leading-snug font-semibold">
            <Link href={href} className="after:absolute after:inset-0 hover:underline">
              {student.name}
            </Link>
          </h3>
          <p className="text-sm text-muted-foreground">Sponsored since {dateFmt.format(new Date(student.since))}</p>
          <div className="mt-2">
          {student.enrolled ? (
            <Badge tone="success">
              <CircleCheckBigIcon aria-hidden="true" /> Enrolled{student.cohort ? ` · ${student.cohort}` : ""}
            </Badge>
          ) : (
            <Badge tone="warning">Not currently enrolled</Badge>
          )}
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <Stat icon={BookOpenCheckIcon} label="Lessons" value={String(student.lessons.done)} detail={`of ${student.lessons.total}`} />
        <Stat icon={VideoIcon} label="Classes" value={String(student.classes.attended)} detail={`of ${student.classes.held}`} />
        <Stat icon={PlayCircleIcon} label="Recordings" value={String(student.recordings.watched)} detail="watched" />
      </dl>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold text-muted-foreground">Tasks</h4>
        <TaskBar tasks={student.tasks} />
      </div>
      <span className="flex items-center gap-1 self-end text-sm font-semibold text-primary">
        See their work <ArrowRightIcon className="size-4" aria-hidden="true" />
      </span>
    </Card>
  );
}
