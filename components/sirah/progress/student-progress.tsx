import Link from "next/link";
import type { ProgressScope } from "@/lib/lms/student-progress";
import { cohortProgress } from "@/lib/lms/student-progress";
import s from "./progress.module.css";

type Params = { cohort?: string; sort?: string; student?: string; task?: string };
type CohortData = NonNullable<Awaited<ReturnType<typeof cohortProgress>>>;

function url(base: string, options: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value) query.set(key, value);
  return `${base}${query.size ? `?${query}` : ""}`;
}
function pill(submitted: boolean) { return <span className={`${s.pill} ${submitted ? s.submitted : s.pending}`}>{submitted ? "Submitted" : "Not submitted"}</span>; }
function Submission({ submission }: { submission: CohortData["submissions"][number] }) {
  return <div className={s.submission}>
    <p className={s.submittedAt}>Submitted <time dateTime={submission.submittedAt.toISOString()}>{submission.submittedAt.toUTCString()}</time></p>
    <p className={s.answer}>{submission.answer}</p>
    {submission.link && <p><a href={submission.link} target="_blank" rel="noopener noreferrer">Open submitted link</a></p>}
    {submission.attachments.length > 0 && <ul className={s.files}>{submission.attachments.map((file) => <li key={file.id}><a href={`/api/sirah/tasks/attachments/${encodeURIComponent(file.id)}`}>{file.filename}</a></li>)}</ul>}
  </div>;
}
function Matrix({ data, base, sort }: { data: CohortData; base: string; sort: string }) {
  const { students, submissions, cohort } = data;
  const tasks = data.tasks.filter((task) => task.available);
  const submissionIds = new Set(submissions.map((entry) => `${entry.studentId}:${entry.taskId}`));
  const rows = students.map((student) => {
    const done = tasks.filter((task) => submissionIds.has(`${student.id}:${task.id}`)).length;
    return { student, done, percent: tasks.length ? Math.round(done * 100 / tasks.length) : null };
  }).sort((a, b) => sort === "progress" ? (b.percent ?? -1) - (a.percent ?? -1) || a.student.fullName.localeCompare(b.student.fullName) : a.student.fullName.localeCompare(b.student.fullName));
  return <section className={s.card} aria-label={`${cohort} progress`}>
    <div className={s.cardHead}><div><h2>{cohort}</h2><p>{students.length} students · {tasks.length} published tasks</p></div></div>
    {!students.length ? <p className={s.empty}>No currently enrolled students in this cohort.</p> : <div className={s.scroll}><table className={s.table}>
      <thead><tr><th scope="col">Student</th><th scope="col">Progress</th>{tasks.map((task) => <th scope="col" key={task.id}><Link href={url(base, { cohort, task: task.id })}>{task.title}</Link><small>{task.classTitle}</small></th>)}</tr></thead>
      <tbody>{rows.map(({ student, done, percent }) => <tr key={student.id}><th scope="row"><Link href={url(base, { cohort, student: student.id })}>{student.fullName}</Link><small>{student.email}</small></th><td><strong>{percent === null ? "—" : `${percent}%`}</strong><small>{done} / {tasks.length} submitted</small></td>{tasks.map((task) => <td key={task.id}>{pill(submissionIds.has(`${student.id}:${task.id}`))}</td>)}</tr>)}</tbody>
    </table></div>}
    {!tasks.length && <p className={s.empty}>No published tasks available for this cohort.</p>}
  </section>;
}
function StudentDetail({ data, studentId, base }: { data: CohortData; studentId: string; base: string }) {
  const student = data.students.find((row) => row.id === studentId);
  if (!student) return <p className={s.empty}>Student not found in this cohort.</p>;
  return <section className={s.card}><div className={s.cardHead}><div><h2>{student.fullName}</h2><p>{student.email} · {data.cohort}</p></div></div>
    {!data.tasks.length && <p className={s.empty}>No published tasks available.</p>}
    <ul className={s.details}>{data.tasks.filter((task) => task.available || data.submissions.some((entry) => entry.studentId === student.id && entry.taskId === task.id)).map((task) => {
      const submission = data.submissions.find((entry) => entry.studentId === student.id && entry.taskId === task.id);
      return <li key={task.id}><div className={s.detailHead}><div><h3><Link href={url(base, { cohort: data.cohort, task: task.id })}>{task.title}</Link></h3><p>{task.classTitle}{task.available ? "" : " ? No longer available to students"}</p></div>{pill(Boolean(submission))}</div>{submission && <Submission submission={submission} />}</li>;
    })}</ul>
  </section>;
}
function TaskDetail({ data, taskId, base }: { data: CohortData; taskId: string; base: string }) {
  const task = data.tasks.find((row) => row.id === taskId);
  if (!task) return <p className={s.empty}>Task not found in this cohort.</p>;
  const students = [...data.students].sort((a, b) => a.fullName.localeCompare(b.fullName));
  return <section className={s.card}><div className={s.cardHead}><div><h2>{task.title}</h2><p>{task.classTitle} · {data.cohort}</p></div></div>
    {!students.length && <p className={s.empty}>No currently enrolled students in this cohort.</p>}
    <ul className={s.details}>{students.map((student) => {
      const submission = data.submissions.find((entry) => entry.studentId === student.id && entry.taskId === task.id);
      return <li key={student.id}><div className={s.detailHead}><div><h3><Link href={url(base, { cohort: data.cohort, student: student.id })}>{student.fullName}</Link></h3><p>{student.email}</p></div>{pill(Boolean(submission))}</div>{submission && <Submission submission={submission} />}</li>;
    })}</ul>
  </section>;
}
export async function StudentProgress({ scope, base, params }: { scope: ProgressScope; base: string; params: Params }) {
  const selected = params.cohort || "";
  // A requested cohort outside this scope never falls back to a valid one.
  if (selected && !scope.cohorts.includes(selected)) return <div className={s.page}><p className={s.empty}>Cohort not found.</p></div>;
  if ((params.student || params.task) && !selected) return <div className={s.page}><p className={s.empty}>Choose a cohort to view this record.</p></div>;
  const cohorts = selected ? [selected] : scope.cohorts;
  const data = await Promise.all(cohorts.map((cohort) => cohortProgress(cohort)));
  const sort = params.sort === "progress" ? "progress" : "name";
  const detail = Boolean(params.student || params.task);
  return <div className={s.page}>
    <header className={s.header}><div><p className={s.eyebrow}>Sīrah classroom</p><h1>Student progress</h1><p>Review submitted work across published tasks. Progress is the share of available tasks submitted by each student.</p></div>{detail && <Link className={s.back} href={url(base, { cohort: selected })}>Back to progress</Link>}</header>
    {!detail && <form method="get" className={s.filters}><label>Cohort<select name="cohort" defaultValue={selected}><option value="">All cohorts</option>{scope.cohorts.map((cohort) => <option key={cohort} value={cohort}>{cohort}</option>)}</select></label><label>Sort by<select name="sort" defaultValue={sort}><option value="name">Name</option><option value="progress">Progress, highest first</option></select></label><button type="submit">Apply filters</button></form>}
    {!scope.cohorts.length && <p className={s.empty}>No cohorts are assigned to you yet.</p>}
    {data.map((entry, index) => !entry ? <p className={s.empty} key={cohorts[index]}>Tasks are not available yet.</p> : params.student ? <StudentDetail key={entry.cohort} data={entry} studentId={params.student} base={base} /> : params.task ? <TaskDetail key={entry.cohort} data={entry} taskId={params.task} base={base} /> : <Matrix key={entry.cohort} data={entry} base={base} sort={sort} />)}
  </div>;
}
