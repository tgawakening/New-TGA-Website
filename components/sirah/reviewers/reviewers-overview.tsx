"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmDialog } from "@/components/confirm-dialog";
import { REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { sameAccount } from "@/lib/lms/review-rules";
import { MAX_QUALITY_SCORE } from "@/lib/scoring/config";
import type { AssignedStudent, ManagerActivity } from "@/services/reviewer-assignment.service";
import { studentProgressHref } from "./href";
import s from "./reviewers.module.css";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Each manager's load and marking, and who reviews each student. The picker
 * never offers a student their own account; the API refuses it too. */
export function ReviewersOverview({ managers, students }: { managers: ManagerActivity[]; students: AssignedStudent[] }) {
  const router = useRouter();
  // Review Leads can own students, but are only shared new ones when ticked.
  const [sharing, setSharing] = useState<string[]>(() => managers.filter((manager) => !manager.isReviewLead).map((manager) => manager.id));
  const [show, setShow] = useState("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const unassigned = students.filter((student) => !student.managerId).length;
  const chosen = managers.filter((manager) => sharing.includes(manager.id));
  const q = search.trim().toLowerCase();
  const visible = students.filter((student) => (show === "all" || (show === "none" ? !student.managerId : student.managerId === show)) && (!q || `${student.fullName} ${student.email}`.toLowerCase().includes(q)));

  async function send(key: string, body: object, done: (result: { assigned: number; left: number }) => string) {
    setBusy(key);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/admin/sirah/reviewer-assignments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save the assignment.");
      setNotice(done(result));
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the assignment.");
    } finally {
      setBusy("");
    }
  }
  async function distribute() {
    const ok = await confirmDialog({
      title: "Share out unassigned students?",
      message: `Assign ${plural(unassigned, "unassigned student")} evenly across ${chosen.map((manager) => manager.fullName).join(", ")}? Students who already have a manager stay where they are.`,
      confirmLabel: "Assign students",
    });
    if (!ok) return;
    await send("share", { action: "DISTRIBUTE", managerUserIds: chosen.map((manager) => manager.id) }, ({ assigned, left }) =>
      `${plural(assigned, "student")} assigned.${left ? ` ${plural(left, "student")} could not be: nobody chosen may review them.` : ""}`);
  }

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>Reviewers</h1>
          <p>Who reviews each student, how much is waiting, and how each manager scores.</p>
        </div>
      </header>
      {notice && <p className={s.notice} role="status">{notice}</p>}
      {error && <p className={s.error} role="alert">{error}</p>}

      <section className={s.section} aria-labelledby="managers-title">
        <div className={s.sectionHead}>
          <h2 id="managers-title">Managers</h2>
          <button type="button" disabled={Boolean(busy) || !unassigned || !chosen.length} onClick={distribute}>
            {busy === "share" ? "Assigning…" : unassigned ? `Share out ${plural(unassigned, "unassigned student")}` : "Every student is assigned"}
          </button>
        </div>
        {managers.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Manager</th><th>Students</th><th>Pending</th><th>Reviewed by them</th><th>Average given</th><th>Include when sharing</th></tr></thead>
              <tbody>
                {managers.map((manager) => (
                  <tr key={manager.id}>
                    <td><strong>{manager.fullName}</strong>{manager.isReviewLead && <span className={s.tag}>{REVIEW_LEAD_LABEL}</span>}<small>{manager.email}</small></td>
                    <td data-label="Students">{manager.students}</td>
                    <td data-label="Pending"><span className={manager.pending ? s.waiting : s.clear}>{manager.pending}</span></td>
                    <td data-label="Reviewed by them">{manager.reviewed}</td>
                    <td data-label="Average given">{manager.averageGiven === null ? "—" : `${manager.averageGiven.toFixed(1)} / ${MAX_QUALITY_SCORE}`}</td>
                    <td data-label="Include when sharing">
                      <input type="checkbox" aria-label={`Include ${manager.fullName} when sharing out students`} checked={sharing.includes(manager.id)} onChange={(event) => setSharing((current) => (event.target.checked ? [...current, manager.id] : current.filter((id) => id !== manager.id)))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No active Managers yet. Add them on Access and roles.</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="students-title">
        <div className={s.sectionHead}>
          <h2 id="students-title">Students</h2>
          <div className={s.filters}>
            <label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" /></label>
            <label>Manager
              <select value={show} onChange={(event) => setShow(event.target.value)}>
                <option value="all">All students ({students.length})</option>
                <option value="none">Unassigned ({unassigned})</option>
                {managers.map((manager) => <option key={manager.id} value={manager.id}>{manager.fullName} ({manager.students})</option>)}
              </select>
            </label>
          </div>
        </div>
        {visible.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Student</th><th>Pending</th><th>Reviewed</th><th>Assigned manager</th></tr></thead>
              <tbody>
                {visible.map((student) => (
                  <tr key={student.id}>
                    <td><Link href={studentProgressHref(student)}>{student.fullName}</Link><small>{student.email}</small></td>
                    <td data-label="Pending"><span className={student.pending ? s.waiting : s.clear}>{student.pending}</span></td>
                    <td data-label="Reviewed">{student.reviewed}</td>
                    <td data-label="Assigned manager">
                      <select
                        aria-label={`Manager for ${student.fullName}`}
                        value={student.managerId ?? ""}
                        disabled={Boolean(busy)}
                        onChange={(event) => {
                          const manager = managers.find((entry) => entry.id === event.target.value);
                          if (manager) void send(student.id, { action: "ASSIGN", studentIds: [student.id], managerUserId: manager.id }, () => `${student.fullName} is now assigned to ${manager.fullName}.`);
                        }}
                      >
                        <option value="" disabled>Unassigned</option>
                        {managers.filter((manager) => !sameAccount(manager, student)).map((manager) => <option key={manager.id} value={manager.id}>{manager.fullName}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>{students.length ? "No students match." : "No currently enrolled students."}</p>
        )}
      </section>
    </div>
  );
}
