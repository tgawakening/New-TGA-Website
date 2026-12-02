import { FlaskConicalIcon, MessageSquareQuoteIcon, RadioIcon } from "lucide-react";
import type { FamilyChild, FamilyToday } from "@/lib/today/types";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Countdown } from "../countdown";
import { EmptyState } from "../empty-state";
import { TaskRow } from "../task-card";
import { TodayHeader } from "./parts";

function Initials({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-soft text-lg font-semibold text-accent-foreground">
      {name.slice(0, 1)}
    </span>
  );
}

function ChildCard({ child }: { child: FamilyChild }) {
  const due = child.tasks.filter((task) => task.status === "not_started" || task.status === "needs_another_try").length;
  const headingId = `child-${child.id}`;
  return (
    <Card aria-labelledby={headingId} role="region">
      <div className="flex items-center gap-4">
        <Initials name={child.name} />
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-xl font-semibold">
            {child.name}
          </h2>
          <p className="text-sm text-muted-foreground">{child.course}</p>
        </div>
        {due > 0 ? <Badge tone="warning">{due} to do</Badge> : <Badge tone="success">All caught up</Badge>}
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        <div className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            <RadioIcon className="size-4 text-primary" aria-hidden="true" /> Next class
          </h3>
          {child.nextClass ? (
            <>
              <p className="text-base font-semibold">{child.nextClass.title}</p>
              <p className="text-sm text-muted-foreground">
                <time dateTime={child.nextClass.startsAt}>{child.nextClass.when}</time>
              </p>
              <Badge tone="outline">
                <Countdown startsAt={child.nextClass.startsAt} />
                <span aria-hidden="true">to go</span>
              </Badge>
            </>
          ) : (
            <EmptyState compact illustration="calendar" title="No class scheduled yet." className="items-start py-0 text-left" />
          )}
        </div>

        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold text-muted-foreground">Tasks</h3>
          {child.tasks.length ? (
            <ul className="divide-y divide-border">
              {child.tasks.map((task) => (
                <TaskRow key={task.id} task={task} />
              ))}
            </ul>
          ) : (
            <EmptyState compact illustration="tasks" title="No tasks set yet." className="items-start py-0 text-left" />
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            <MessageSquareQuoteIcon className="size-4 text-primary" aria-hidden="true" /> Teacher feedback
          </h3>
          {child.feedback.length ? (
            <ul className="flex flex-col gap-3">
              {child.feedback.map((item) => (
                <li key={item.id}>
                  <blockquote className="border-s-2 border-primary ps-3 text-base">{item.excerpt}</blockquote>
                  <p className="mt-1 ps-3 text-sm text-muted-foreground">
                    {item.from} · {item.when}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact illustration="conversation" title="No new feedback." className="items-start py-0 text-left" />
          )}
        </div>
      </div>
    </Card>
  );
}

export function FamilyTodayView({ data, date }: { data: FamilyToday; date: string }) {
  return (
    <div className="text-lg">
      {data.placeholder && (
        <div role="note" className="mb-6 flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-soft p-4 text-base">
          <FlaskConicalIcon className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <p>
            <strong className="font-semibold">Sample data.</strong> Parent accounts are not linked to children yet, so this view shows how the Family home will
            look. Nothing here is a real student.
          </p>
        </div>
      )}
      <TodayHeader date={date} name={data.firstName} intro="How your family's learning is going this week." />
      {data.children.length ? (
        <div className="flex flex-col gap-5">
          {data.children.map((child) => (
            <ChildCard key={child.id} child={child} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState illustration="family" title="Once your children are linked to your account, their classes and tasks will appear here." />
        </Card>
      )}
    </div>
  );
}
