import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { studentTaskDetail } from "@/lib/lms/tasks";
import { TaskBody } from "@/components/sirah/tasks/task-body";
import { TaskAnswerForm } from "@/components/sirah/tasks/task-answer-form";
import { loadShell, ShellPage, STUDENT_FIRST } from "@/components/app/shell-page";
import { PageOpening } from "@/components/indigo/classroom/parts";
import s from "@/components/indigo/classroom/classroom.module.css";
import t from "@/components/sirah/tasks/tasks.module.css";

export const dynamic = "force-dynamic";
export default async function StudentTask({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionIdentity();
  if (!user) redirect("/login");
  const { id } = await params;
  const task = await studentTaskDetail(user.id, id);
  if (!task) notFound();
  const submission = task.submissions[0];
  return <ShellPage activeId="live" shell={await loadShell(STUDENT_FIRST)}><div className={s.page} data-stagger><PageOpening back={{ href: "/seerah/classroom/schedule#recordings", label: "Classes" }} />
    <section className={t.taskPage}><div className={t.taskCard}><p className={s.eyebrow}>Class task</p><h1>{task.title}</h1>
      <h2>Instructions</h2><TaskBody body={task.body} /></div>
      <TaskAnswerForm taskId={task.id} initialAnswer={submission?.answer || ""} initialLink={submission?.link || ""} initialSubmittedAt={submission?.submittedAt.toISOString() || null} attachments={submission?.attachments || []} />
      <p className={t.backLink}><Link href="/seerah/classroom/schedule#recordings">Back to classes and recordings</Link></p>
    </section></div></ShellPage>;
}
