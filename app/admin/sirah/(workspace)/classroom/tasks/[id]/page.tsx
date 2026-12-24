import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { tasksAvailable } from "@/lib/lms/tasks";
import { TaskEditor } from "@/components/sirah/tasks/task-editor";
import { TaskResourcePicker } from "@/components/sirah/tasks/task-resource-picker";
import { pickableResources, taskResourceIds } from "@/lib/classwork/task-resources";
import { sirahFont } from "@/lib/sirah/font";
import "@/app/seerah/classroom/tokens.css";
import { currentReviewer } from "@/lib/classwork/policy";
import { rubricOptions } from "@/lib/classwork/rubrics";
import { BUILT_IN_RUBRIC_ID } from "@/lib/classwork/status";
import { SCORE_TYPES, SCORE_TYPE_LABELS, SCORE_WEIGHTS } from "@/lib/scoring/config";
import { publishTask, updateTask } from "../actions";
import styles from "@/components/sirah/admin-classroom.module.css";

export const dynamic = "force-dynamic";

/** A Date as the value of a datetime-local input, in UK time. */
function ukLocal(at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export default async function AdminTaskDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (!(await taskAdminRole())) redirect("/admin/sirah");
  if (!(await tasksAvailable())) notFound();
  const { id } = await params;
  const task = await prisma.lmsTask.findUnique({ where: { id }, include: { session: { select: { title: true } }, recording: { select: { session: { select: { title: true } } } }, externalRecording: { select: { title: true } }, submissions: { include: { student: { select: { fullName: true, email: true } }, attachments: { select: { id: true, filename: true } } }, orderBy: { submittedAt: "desc" } } } });
  if (!task) notFound();
  const { notice, error } = await searchParams;
  const rubrics = await rubricOptions(await currentReviewer());
  // An archived or unknown template already reads as the built-in default (rubricFor), so show that.
  const rubricChoice = rubrics.some((r) => r.id === task.rubricTemplateId) ? task.rubricTemplateId! : "";
  return <section className={`${styles.screen} ${sirahFont.variable}`} data-theme="sirah-classroom">
    <p><Link href="/admin/sirah/classroom/tasks">All tasks</Link></p>
    <header className={styles.intro}><div><h2 className={styles.title}>{task.title}</h2><p className={styles.lede}>{task.session?.title || task.recording?.session.title || task.externalRecording?.title} · {task.publishedAt ? "Published" : "Draft"}</p></div></header>
    {notice && <p className={styles.flash} role="status">{notice}</p>}{error && <p className={styles.flashError} role="alert">{error}</p>}
    <section className={styles.card}><h3 className={styles.cardTitle}>Edit task</h3><form action={updateTask} className={styles.inlineForm}>
      <input type="hidden" name="id" value={task.id} />
      <label className={styles.field}>Title<input className={styles.input} name="title" defaultValue={task.title} required maxLength={191} /></label>
      <label className={styles.field}>Task type<select className={styles.input} name="type" defaultValue={task.type ?? ""}><option value="">No type</option><option value="notes">Notes</option><option value="reflection">Reflection</option><option value="worksheet">Worksheet</option><option value="drawing">Drawing</option></select></label>
      <label className={styles.field}>Counts towards score as<select className={styles.input} name="scoreType" defaultValue={task.scoreType}>{SCORE_TYPES.map((type) => <option key={type} value={type}>{SCORE_TYPE_LABELS[type]} (weight {SCORE_WEIGHTS[type]})</option>)}</select></label>
      <label className={styles.field}>Due (UK time, optional)<input className={styles.input} type="datetime-local" name="dueAt" defaultValue={task.dueAt ? ukLocal(task.dueAt) : ""} /></label>
      <label className={styles.field}>Rubric<select className={styles.input} name="rubricTemplateId" defaultValue={rubricChoice}>{rubrics.map((r) => <option key={r.id} value={r.id === BUILT_IN_RUBRIC_ID ? "" : r.id}>{r.name} ({r.levels.length} levels)</option>)}</select></label>
      <TaskEditor initial={task.body} /><TaskResourcePicker resources={await pickableResources()} selected={taskResourceIds(task.resourceIds)} /><button className={styles.primary}>Save changes</button>
    </form><form action={publishTask}><input type="hidden" name="id" value={task.id} /><input type="hidden" name="publish" value={task.publishedAt ? "0" : "1"} /><button className={styles.secondary}>{task.publishedAt ? "Unpublish task" : "Publish task"}</button></form></section>
    <section className={styles.card}><h3 className={styles.cardTitle}>Submissions ({task.submissions.length})</h3>
      {task.submissions.length ? <ul className={styles.rows}>{task.submissions.map(submission => <li key={submission.id} className={styles.row}><div>
        <strong>{submission.student.fullName}</strong> · {submission.student.email}<p>Submitted <time dateTime={submission.submittedAt.toISOString()}>{submission.submittedAt.toUTCString()}</time></p>
        {submission.answer && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{submission.answer}</p>}{submission.link && <p><a href={submission.link} target="_blank" rel="noopener noreferrer">Open the Google Docs link</a></p>}{submission.attachments.length > 0 && <ul>{submission.attachments.map(file => <li key={file.id}><a href={`/api/sirah/tasks/attachments/${encodeURIComponent(file.id)}`}>{file.filename}</a></li>)}</ul>}
      </div></li>)}</ul> : <p>No submissions yet.</p>}
    </section>
  </section>;
}
