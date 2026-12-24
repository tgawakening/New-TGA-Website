import Link from "next/link";
import type { ProgressScope } from "@/lib/lms/student-progress";
import { cohortProgress } from "@/lib/lms/student-progress";
import { mayReviewStudent, type ReviewScope } from "@/lib/lms/review-rules";
import s from "./progress.module.css";
import { ProgressDashboard } from "./progress-dashboard";
import { TaskCard } from "./task-card";
import { TaskReview } from "./task-review";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

type Params = { cohort?: string; sort?: string; student?: string; task?: string };
type Progress = NonNullable<Awaited<ReturnType<typeof cohortProgress>>>;
/** A cohort's progress, each student marked with whether the viewer may review them. */
export type ReviewableProgress = Omit<Progress, "students"> & { students: (Progress["students"][number] & { canReview: boolean })[] };
type CohortData = ReviewableProgress;

function url(base: string, options: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value) query.set(key, value);
  return `${base}${query.size ? `?${query}` : ""}`;
}
function StudentDetail({ data, studentId, base, zone }: { data: CohortData; studentId: string; base: string; zone: string }) {
  const student = data.students.find((row) => row.id === studentId);
  if (!student) return <p className={s.empty}>Student not found in this cohort.</p>;
  const tasks = data.tasks.filter((task) => task.available || data.submissions.some((entry) => entry.studentId === student.id && entry.taskId === task.id));
  return <section className={s.card}><div className={s.cardHead}><div><h2>{student.fullName}</h2><p>{student.email} · {data.cohort}</p></div></div>
    {!tasks.length && <p className={s.empty}>No published tasks available.</p>}
    <div className={s.taskStack}>{tasks.map((task) => {
      const submission = data.submissions.find((entry) => entry.studentId === student.id && entry.taskId === task.id);
      return <TaskCard key={task.id} title={task.title} href={url(base, { cohort: data.cohort, task: task.id })} subtitle={`${task.classTitle}${task.available ? "" : " · No longer available to students"}`} submission={submission} zone={zone} canReview={student.canReview} />;
    })}</div>
  </section>;
}
function TaskDetail({ data, taskId, base, zone }: { data: CohortData; taskId: string; base: string; zone: string }) {
  const task = data.tasks.find((row) => row.id === taskId);
  if (!task) return <p className={s.empty}>Task not found in this cohort.</p>;
  const students = [...data.students].sort((a, b) => a.fullName.localeCompare(b.fullName));
  // Only what the review workspace shows crosses to the client.
  const entries = students.map((student) => ({
    student: { id: student.id, fullName: student.fullName, email: student.email },
    submission: data.submissions.find((entry) => entry.studentId === student.id && entry.taskId === task.id),
    canReview: student.canReview,
  }));
  const studentHref = Object.fromEntries(students.map((student) => [student.id, url(base, { cohort: data.cohort, student: student.id })]));
  return <section className={s.card}><div className={s.cardHead}><div><h2>{task.title}</h2><p>{task.classTitle} · {data.cohort}{task.available ? "" : " · No longer available to students"}</p></div></div>
    <TaskReview key={task.id} entries={entries} zone={zone} studentHref={studentHref} />
  </section>;
}
export async function StudentProgress({ scope, base, params, review }: { scope: ProgressScope; base: string; params: Params; /** Whose work the viewer may review; none (teachers) shows the marks only. */ review?: ReviewScope }) {
  const selected = params.cohort || "";
  // A requested cohort outside this scope never falls back to a valid one.
  if (selected && !scope.cohorts.includes(selected)) return <div className={s.page}><p className={s.empty}>Cohort not found.</p></div>;
  if ((params.student || params.task) && !selected) return <div className={s.page}><p className={s.empty}>Choose a cohort to view this record.</p></div>;
  const cohorts = (params.student || params.task) && selected ? [selected] : scope.cohorts;
  const data = (await Promise.all(cohorts.map((cohort) => cohortProgress(cohort)))).map((entry): CohortData | null => entry && { ...entry, students: entry.students.map((student) => ({ ...student, canReview: Boolean(review && mayReviewStudent(review, student)) })) });
  const detail = Boolean(params.student || params.task);
  const zone = (await viewerTimeZone()) ?? "Asia/Karachi";
  return <div className={s.page}>
    <header className={s.header}><div><p className={s.eyebrow}>Sīrah classroom</p><h1>Student progress</h1><p>Review submitted work across published tasks and mark it reviewed. Progress is the share of available tasks submitted by each student. Score is the points earned from reviewed work, out of the points available since the student joined.</p>{review?.students && <p>You can review the students assigned to you: see <Link href="/admin/sirah/my-reviews">My students to review</Link>.</p>}</div>{detail && <Link className={s.back} href={url(base, { cohort: selected })}>Back to progress</Link>}</header>
    {!detail && <ProgressDashboard data={data.filter((entry): entry is CohortData => entry !== null)} cohorts={scope.cohorts} base={base} initialCohort={selected} zone={zone} />}
    {!scope.cohorts.length && <p className={s.empty}>No cohorts are assigned to you yet.</p>}
    {data.map((entry, index) => !entry ? <p className={s.empty} key={cohorts[index]}>Tasks are not available yet.</p> : params.student ? <StudentDetail key={entry.cohort} data={entry} studentId={params.student} base={base} zone={zone} /> : params.task ? <TaskDetail key={entry.cohort} data={entry} taskId={params.task} base={base} zone={zone} /> : null)}
  </div>;
}
