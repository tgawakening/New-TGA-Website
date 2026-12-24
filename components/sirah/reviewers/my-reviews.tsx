import type { ReactNode } from "react";
import Link from "next/link";
import type { reviewQueueFor } from "@/services/reviewer-assignment.service";
import { studentProgressHref } from "./href";
import s from "./reviewers.module.css";

export function MyReviews({ queue, assignLink }: { queue: Awaited<ReturnType<typeof reviewQueueFor>>; assignLink?: ReactNode }) {
  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>My students to review</h1>
          <p>The students assigned to you, with the most work waiting first.</p>
        </div>
        {assignLink}
      </header>
      <dl className={s.stats}>
        <div><dt>Students assigned</dt><dd>{queue.students.length}</dd></div>
        <div><dt>Pending review</dt><dd>{queue.pending}</dd></div>
        <div><dt>Reviewed</dt><dd>{queue.reviewed}</dd></div>
      </dl>
      {queue.students.length ? (
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>Student</th><th>Cohort</th><th>Pending</th><th>Reviewed</th><th><span className={s.srOnly}>Open</span></th></tr></thead>
            <tbody>
              {queue.students.map((student) => (
                <tr key={student.id}>
                  <td><strong>{student.fullName}</strong><small>{student.email}</small></td>
                  <td data-label="Cohort">{student.cohort}</td>
                  <td data-label="Pending"><span className={student.pending ? s.waiting : s.clear}>{student.pending}</span></td>
                  <td data-label="Reviewed">{student.reviewed}</td>
                  <td><Link href={studentProgressHref(student)}>{student.pending ? "Review work" : "Open"}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={s.empty}>No students are assigned to you yet. They appear here once someone assigns them.</p>
      )}
    </div>
  );
}
