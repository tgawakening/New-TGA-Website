import Link from "next/link";
import { ArrowRightIcon, NotebookPenIcon } from "lucide-react";
import type { TaskItem } from "@/lib/today/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusChip } from "./status-chip";

const ACTION: Record<TaskItem["status"], string> = {
  not_started: "Start this task",
  submitted: "View your answer",
  reviewed: "Read the feedback",
  needs_another_try: "Try again",
};

export function TaskCard({ task, eyebrow = "Today's task" }: { task: TaskItem; eyebrow?: string }) {
  return (
    <Card className="h-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <NotebookPenIcon className="size-4 text-primary" aria-hidden="true" />
          {eyebrow}
        </p>
        <StatusChip status={task.status} />
      </div>
      <h3 className="text-xl leading-snug font-semibold text-balance">{task.title}</h3>
      {task.context && <p className="text-base text-muted-foreground">{task.context}</p>}
      <div className="mt-auto pt-1">
        <Button asChild variant={task.status === "not_started" || task.status === "needs_another_try" ? "default" : "secondary"}>
          <Link href={task.href}>
            {ACTION[task.status]}
            <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </Card>
  );
}

/** A compact task line for lists (the Family view). */
export function TaskRow({ task }: { task: TaskItem }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <Link href={task.href} className="min-h-11 min-w-0 flex-1 content-center rounded-sm text-base font-semibold hover:underline">
        {task.title}
      </Link>
      <StatusChip status={task.status} />
    </li>
  );
}
