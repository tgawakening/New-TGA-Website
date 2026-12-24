import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { taskAdminRole } from "@/lib/lms/task-admin-access";
import { tasksAvailable } from "@/lib/lms/tasks";
import { TaskEditor } from "@/components/sirah/tasks/task-editor";
import { TaskResourcePicker } from "@/components/sirah/tasks/task-resource-picker";
import { pickableResources } from "@/lib/classwork/task-resources";
import { sirahFont } from "@/lib/sirah/font";
import "@/app/seerah/classroom/tokens.css";
import { currentReviewer } from "@/lib/classwork/policy";
import { rubricOptions } from "@/lib/classwork/rubrics";
import { BUILT_IN_RUBRIC_ID } from "@/lib/classwork/status";
import { DEFAULT_SCORE_TYPE, SCORE_TYPES, SCORE_TYPE_LABELS, SCORE_WEIGHTS } from "@/lib/scoring/config";
import { createTask } from "./actions";
import styles from "@/components/sirah/admin-classroom.module.css";

export const dynamic = "force-dynamic";
export default async function AdminTasks({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (!(await taskAdminRole())) redirect("/admin/sirah");
  const { notice, error } = await searchParams;
  if (!(await tasksAvailable())) return <section className={styles.card}><h2>Class tasks</h2><p>Tasks will be available after the tasks database migration is deployed.</p></section>;
  const [tasks, sessions, recordings, external, resources, rubrics] = await Promise.all([
    prisma.lmsTask.findMany({ include: { session: { select: { title: true } }, recording: { select: { session: { select: { title: true } } } }, externalRecording: { select: { title: true } }, _count: { select: { submissions: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.lmsSession.findMany({ select: { id: true, title: true, cohortId: true, startsAt: true }, orderBy: { startsAt: "desc" } }),
    prisma.recording.findMany({ select: { id: true, session: { select: { title: true, cohortId: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.lmsResource.findMany({ where: { kind: "LINK", contentType: "video/x-external-recording", parentRecordingId: null, OR: [{ sessionId: { not: null } }, { sessionId: null, cohortId: null }] }, select: { id: true, title: true }, orderBy: { createdAt: "desc" } }),
    pickableResources(),
    currentReviewer().then(rubricOptions),
  ]);
  return <section className={`${styles.screen} ${sirahFont.variable}`} data-theme="sirah-classroom">
    <header className={styles.intro}><div><h2 className={styles.title}>Class tasks</h2><p className={styles.lede}>Create a task for a session or recording. Drafts are private until published.</p></div></header>
    {notice && <p className={styles.flash} role="status">{notice}</p>}{error && <p className={styles.flashError} role="alert">{error}</p>}
    <section className={styles.card}><h3 className={styles.cardTitle}>New task</h3><form action={createTask} className={styles.inlineForm}>
      <label className={styles.field}>Class or recording<select className={styles.input} name="target" required defaultValue=""><option value="" disabled>Choose a class or recording</option>
        {sessions.map(item => <option key={item.id} value={`session:${item.id}`}>Session: {item.title} · {item.cohortId} · {item.startsAt.toISOString().slice(0, 10)}</option>)}
        {recordings.map(item => <option key={item.id} value={`recording:${item.id}`}>Zoom recording: {item.session.title} · {item.session.cohortId}</option>)}
        {external.map(item => <option key={item.id} value={`external:${item.id}`}>Recording: {item.title}</option>)}
      </select></label>
      <label className={styles.field}>Title<input className={styles.input} name="title" required maxLength={191} /></label>
      <label className={styles.field}>Task type<select className={styles.input} name="type" defaultValue=""><option value="">No type</option><option value="notes">Notes</option><option value="reflection">Reflection</option><option value="worksheet">Worksheet</option><option value="drawing">Drawing</option></select></label>
      <label className={styles.field}>Counts towards score as<select className={styles.input} name="scoreType" defaultValue={DEFAULT_SCORE_TYPE}>{SCORE_TYPES.map((type) => <option key={type} value={type}>{SCORE_TYPE_LABELS[type]} (weight {SCORE_WEIGHTS[type]})</option>)}</select></label>
      <label className={styles.field}>Due (UK time, optional)<input className={styles.input} type="datetime-local" name="dueAt" /></label>
      <label className={styles.field}>Rubric<select className={styles.input} name="rubricTemplateId" defaultValue="">{rubrics.map((r) => <option key={r.id} value={r.id === BUILT_IN_RUBRIC_ID ? "" : r.id}>{r.name} ({r.levels.length} levels)</option>)}</select></label>
      <TaskEditor /><TaskResourcePicker resources={resources} /><button type="submit" className={styles.primary}>Create draft</button>
    </form></section>
    <section className={styles.card}><h3 className={styles.cardTitle}>Tasks</h3>{tasks.length ? <ul className={styles.rows}>{tasks.map(task => <li className={styles.row} key={task.id}><div><Link href={`/admin/sirah/classroom/tasks/${task.id}`}><strong>{task.title}</strong></Link><p>{task.session?.title || task.recording?.session.title || task.externalRecording?.title || "Class unavailable"} · {task.publishedAt ? "Published" : "Draft"} · {task._count.submissions} submissions</p></div></li>)}</ul> : <p>No tasks yet.</p>}</section>
  </section>;
}
