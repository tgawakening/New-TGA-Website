"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { confirmDialog } from "@/components/confirm-dialog";
import { sameAccount } from "@/lib/lms/review-rules";
import { MAX_QUALITY_SCORE } from "@/lib/scoring/config";
import type { AssignedStudent, ManagerActivity, OwnRecord } from "@/services/reviewer-assignment.service";
import { studentProgressHref } from "./href";
import s from "./reviewers.module.css";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const ownNote = (own: OwnRecord[] = []) =>
  own.map(({ reviewer, givenTo }) => (givenTo ? ` ${reviewer}'s own student record went to ${givenTo}.` : ` ${reviewer}'s own student record is still unassigned: nobody else can review it.`)).join("");

/** Each reviewer's load and marking, and who reviews each student. Three ways
 * to assign: share out evenly, by number, or student by student. The pickers
 * never offer a student their own account; the API refuses it too. */
export function ReviewersOverview({ managers, students }: { managers: ManagerActivity[]; students: AssignedStudent[] }) {
  const router = useRouter();
  const [excluded, setExcluded] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [count, setCount] = useState("");
  const [show, setShow] = useState("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const unassigned = students.filter((student) => !student.managerId).length;
  const chosen = managers.filter((manager) => !excluded.includes(manager.id));
  const receiver = managers.find((manager) => manager.id === target);
  const wanted = Number(count);
  const countError = !count ? "" : !Number.isInteger(wanted) || wanted < 1 ? "Enter a whole number of at least 1." : wanted > unassigned ? `Only ${unassigned} unassigned.` : "";
  const q = search.trim().toLowerCase();
  const visible = students.filter((student) => (show === "all" || (show === "none" ? !student.managerId : student.managerId === show)) && (!q || `${student.fullName} ${student.email}`.toLowerCase().includes(q)));

  async function send(key: string, body: object, done: (result: { assigned: number; own?: OwnRecord[] }) => string) {
    setBusy(key);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/admin/sirah/reviewer-assignments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save the assignment.");
      setNotice(done(result));
      router.refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the assignment.");
      return false;
    } finally {
      setBusy("");
    }
  }
  async function distribute() {
    const ok = await confirmDialog({
      title: "Share out unassigned students?",
      message: `Assign ${plural(unassigned, "unassigned student")} evenly across ${chosen.map((manager) => manager.fullName).join(", ")}? Students who already have a reviewer stay where they are.`,
      confirmLabel: "Assign students",
    });
    if (!ok) return;
    await send("share", { action: "DISTRIBUTE", managerUserIds: chosen.map((manager) => manager.id) }, ({ assigned, own }) =>
      `${plural(assigned, "student")} assigned.${ownNote(own)}`);
  }
  async function assignNumber(event: FormEvent) {
    event.preventDefault();
    if (!receiver || !count || countError) return;
    const ok = await send("number", { action: "ASSIGN_NUMBER", managerUserId: receiver.id, count: wanted }, ({ assigned, own }) => `${plural(assigned, "student")} assigned to ${receiver.fullName}.${ownNote(own)}`);
    if (ok) setCount("");
  }
  const reviewerPicker = (student: AssignedStudent, label: string) => (
    <select
      aria-label={label}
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
  );

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>Reviewers</h1>
          <p>Who reviews each student, how much is waiting, and how each reviewer scores.</p>
        </div>
      </header>
      {notice && <p className={s.notice} role="status">{notice}</p>}
      {error && <p className={s.error} role="alert">{error}</p>}

      <section className={s.section} aria-labelledby="assign-title">
        <div className={s.sectionHead}>
          <h2 id="assign-title">Assign students</h2>
          <p className={s.count}>{unassigned ? `${unassigned} unassigned` : "Every student is assigned"}</p>
        </div>
        <div className={s.ways}>
          <div className={s.way}>
            <h3>Share out evenly</h3>
            <p>Spreads every unassigned student across the {plural(chosen.length, "reviewer")} ticked below.</p>
            <button type="button" disabled={Boolean(busy) || !unassigned || !chosen.length} onClick={distribute}>
              {busy === "share" ? "Assigning…" : unassigned ? `Share out ${plural(unassigned, "student")}` : "Nobody to share out"}
            </button>
          </div>
          <form className={s.way} onSubmit={assignNumber}>
            <h3>Assign by number</h3>
            <p>Gives one reviewer the next unassigned students, in name order.</p>
            <div className={s.fields}>
              <label>Reviewer
                <select value={target} onChange={(event) => setTarget(event.target.value)}>
                  <option value="">Choose a reviewer</option>
                  {managers.map((manager) => <option key={manager.id} value={manager.id}>{manager.fullName} ({manager.students})</option>)}
                </select>
              </label>
              <label>How many
                <input type="number" inputMode="numeric" min={1} max={unassigned} step={1} value={count} onChange={(event) => setCount(event.target.value)} disabled={!unassigned} aria-invalid={Boolean(countError)} aria-describedby="count-error" />
              </label>
              <button type="submit" disabled={Boolean(busy) || !receiver || !count || Boolean(countError)}>{busy === "number" ? "Assigning…" : "Assign"}</button>
            </div>
            <p id="count-error" className={s.fieldError} role="status">{countError}</p>
          </form>
        </div>
      </section>

      <section className={s.section} aria-labelledby="managers-title">
        <div className={s.sectionHead}><h2 id="managers-title">Managers and Community Leads</h2></div>
        {managers.length ? (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Reviewer</th><th>Students</th><th>Pending</th><th>Reviewed by them</th><th>Average given</th><th>Own student record</th><th>Include when sharing</th></tr></thead>
              <tbody>
                {managers.map((manager) => {
                  const own = students.find((student) => student.id === manager.ownStudentId);
                  return (
                  <tr key={manager.id}>
                    <td><strong>{manager.fullName}</strong>{manager.role === "COMMUNITY_LEAD" && <span className={s.tag}>Community Lead</span>}{own && <span className={s.flag}>Also a student</span>}<small>{manager.email}</small></td>
                    <td data-label="Students">{manager.students}</td>
                    <td data-label="Pending"><span className={manager.pending ? s.waiting : s.clear}>{manager.pending}</span></td>
                    <td data-label="Reviewed by them">{manager.reviewed}</td>
                    <td data-label="Average given">{manager.averageGiven === null ? "—" : `${manager.averageGiven.toFixed(1)} / ${MAX_QUALITY_SCORE}`}</td>
                    <td data-label="Own student record">{own ? reviewerPicker(own, `Reviewer for ${manager.fullName}'s own student record`) : <span aria-label="Not a student">—</span>}</td>
                    <td data-label="Include when sharing">
                      <input type="checkbox" aria-label={`Include ${manager.fullName} when sharing out students`} checked={!excluded.includes(manager.id)} onChange={(event) => setExcluded((current) => (event.target.checked ? current.filter((id) => id !== manager.id) : [...current, manager.id]))} />
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.empty}>No active Managers or Community Leads yet. Add them on Access and roles.</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="students-title">
        <div className={s.sectionHead}>
          <h2 id="students-title">Students</h2>
          <div className={s.filters}>
            <label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" /></label>
            <label>Reviewer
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
              <thead><tr><th>Student</th><th>Pending</th><th>Reviewed</th><th>Assigned reviewer</th></tr></thead>
              <tbody>
                {visible.map((student) => (
                  <tr key={student.id}>
                    <td><Link href={studentProgressHref(student)}>{student.fullName}</Link>{managers.some((manager) => manager.ownStudentId === student.id) && <span className={s.flag}>Also a reviewer</span>}<small>{student.email}</small></td>
                    <td data-label="Pending"><span className={student.pending ? s.waiting : s.clear}>{student.pending}</span></td>
                    <td data-label="Reviewed">{student.reviewed}</td>
                    <td data-label="Assigned reviewer">{reviewerPicker(student, `Reviewer for ${student.fullName}`)}</td>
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
