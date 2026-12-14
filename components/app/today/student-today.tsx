import Link from "next/link";
import { CircleCheckIcon, PlayCircleIcon } from "lucide-react";
import type { StudentToday } from "@/lib/today/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SessionCard } from "../session-card";
import { TaskCard } from "../task-card";
import { CourseCard } from "../course-card";
import { EmptyState } from "../empty-state";
import { ProgressRing } from "../progress-ring";
import { TodayHeader } from "./parts";
import { FeeCard } from "./fee-card";

/* Student-facing: 18px body (text-lg on the wrapper), 44px+ targets. */
export function StudentTodayView({ data, date }: { data: StudentToday; date: string }) {
  if (!data.enrolled) {
    return (
      <div className="text-lg">
        <TodayHeader date={date} name={data.firstName} intro="Welcome to the Sīrah classroom." />
        <Card>
          <EmptyState
            illustration="path"
            title="Your classroom opens as soon as your enrolment is confirmed."
            action={{ label: "Check my registration", href: "/dashboard" }}
          />
        </Card>
        {data.fee ? (
          <section aria-labelledby="fee-title" className="mt-5">
            <FeeCard fee={data.fee} />
          </section>
        ) : null}
      </div>
    );
  }

  const { tasks } = data;
  const allDone = tasks.total > 0 && tasks.submitted >= tasks.total;
  const left = tasks.total - tasks.submitted;
  // A month that is due comes first; otherwise the fee sits beside the course.
  const feeDue = data.fee?.state === "due";
  const feeSection = data.fee ? (
    <section aria-labelledby="fee-title" className={feeDue ? "lg:col-span-2" : undefined}>
      <FeeCard fee={data.fee} />
    </section>
  ) : null;

  return (
    <div className="text-lg">
      <TodayHeader
        date={date}
        name={data.firstName}
        intro="Here is your day in the Sīrah classroom."
        badge={data.partner ? <Badge tone="brand" className="tracking-normal normal-case">In partnership with {data.partner}</Badge> : undefined}
      />

      <div className="grid gap-5 lg:grid-cols-2 lg:gap-6" data-stagger>
        {feeDue ? feeSection : null}
        <section aria-label="Next live class" className="lg:col-span-2">
          {data.nextClass ? (
            <SessionCard session={data.nextClass} external={Boolean(data.nextClass.joinable)} />
          ) : (
            <Card className="h-full justify-center">
              <EmptyState illustration="calendar" title="No live class is scheduled yet. We will let you know as soon as one is." action={{ label: "See the schedule", href: "/classes" }} />
            </Card>
          )}
        </section>

        <section aria-labelledby="milestone-title">
          <Card className="h-full items-center text-center">
            <h2 id="milestone-title" className="self-start text-sm font-semibold text-muted-foreground">
              Your tasks
            </h2>
            {tasks.total === 0 ? (
              <EmptyState compact illustration="tasks" title="Tasks from your teachers will appear here." />
            ) : (
              <>
                <ProgressRing value={tasks.submitted} max={tasks.total} size={132} stroke={11} celebrate label={`${tasks.submitted} of ${tasks.total} tasks handed in`}>
                  {allDone ? (
                    <CircleCheckIcon className="size-9 text-success" />
                  ) : (
                    <>
                      <span className="font-display text-4xl font-medium tabular-nums">{tasks.submitted}</span>
                      <span className="text-sm text-muted-foreground">of {tasks.total}</span>
                    </>
                  )}
                </ProgressRing>
                <p className="text-lg font-semibold">
                  {allDone ? (
                    <>
                      Every task handed in, mā shāʾ Allāh
                    </>
                  ) : left === 1 ? (
                    "One more to go"
                  ) : (
                    `${left} more to go`
                  )}
                </p>
                <p className="flex items-center gap-1.5 text-base text-muted-foreground">
                  {tasks.submitted} of {tasks.total} tasks handed in
                </p>
              </>
            )}
          </Card>
        </section>

        <section aria-label="Today's task">
          {data.todayTask ? (
            <TaskCard task={data.todayTask} eyebrow={data.todayTask.status === "not_started" ? "Today's task" : "Your latest task"} />
          ) : (
            <Card className="h-full justify-center">
              <EmptyState compact illustration="tasks" title="No task is due today. Your next task will appear here." />
            </Card>
          )}
        </section>

        <section aria-labelledby="continue-title">
          <Card className="h-full">
            <h2 id="continue-title" className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <PlayCircleIcon className="size-4 text-primary" aria-hidden="true" />
              Continue where you left off
            </h2>
            {data.continueItem ? (
              <>
                <p className="font-display text-2xl leading-snug font-semibold tracking-[-0.01em] text-balance">{data.continueItem.title}</p>
                <p className="text-base text-muted-foreground">{data.continueItem.detail}</p>
                <Button asChild variant="secondary" className="mt-auto self-start">
                  <Link href={data.continueItem.href} {...(data.continueItem.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                    <PlayCircleIcon aria-hidden="true" />
                    Watch again
                  </Link>
                </Button>
              </>
            ) : (
              <EmptyState compact illustration="path" title="Recordings appear here after each class." />
            )}
          </Card>
        </section>

        <section aria-label="Your course">
          <CourseCard
            title={data.course.title}
            href={data.course.href}
            done={data.course.classesDone}
            total={data.course.classesTotal}
            nextUp={data.course.nextUp}
            newActivity={data.course.newActivity}
          />
        </section>

        {feeDue ? null : feeSection}
      </div>
    </div>
  );
}
