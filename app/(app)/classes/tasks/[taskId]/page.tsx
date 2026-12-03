import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { TaskPanelLive } from "@/components/classwork/task-panel-live";
import { SessionSkeleton } from "@/components/classwork/skeletons";
import { classworkShell } from "@/lib/classwork/shell";
import { isId } from "@/lib/classwork/policy";
import { studentTask } from "@/lib/classwork/student-task";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Task | The Global Awakening" };

/* One task, for its student (from Today's Task or a notification). studentTask
 * runs the enrolment + visibility check and reads only the student's own work. */
export default async function TaskPage({ params }: { params: Promise<{ taskId: string }> }) {
  const shell = await classworkShell("student");
  const { taskId } = await params;
  if (!shell?.userId) redirect(`/login?next=/classes/tasks/${encodeURIComponent(taskId)}`);
  if (!isId(taskId)) notFound();
  return (
    <AppShell viewer={shell.viewer} activeId="live" forcedView="student">
      <Suspense fallback={<SessionSkeleton />}>
        <Content userId={shell.userId} name={shell.viewer.name} taskId={taskId} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ userId, name, taskId }: { userId: string; name: string; taskId: string }) {
  const data = await studentTask(userId, name, taskId);
  if (!data) notFound();
  const back = data.task.session ? { href: `/classes/${encodeURIComponent(data.task.session.id)}`, label: data.task.session.title } : { href: "/classes?view=recordings", label: "Live Classes" };
  return (
    <div className="flex flex-col gap-4">
      <Link href={back.href} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary hover:underline">
        <ArrowLeftIcon className="size-4" aria-hidden="true" /> {back.label}
      </Link>
      <TaskPanelLive data={data} />
    </div>
  );
}
