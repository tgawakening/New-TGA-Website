"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { cohortProgress } from "@/lib/lms/student-progress";
import s from "./progress.module.css";
import { SCORE_BANDS, type ScoreBand } from "@/lib/scoring/config";
import { studentScore } from "@/lib/scoring/score";
import { TaskCard, type ProgressReview } from "./task-card";

type Data = NonNullable<Awaited<ReturnType<typeof cohortProgress>>>;
type Segment = "all" | ScoreBand;
// Lowest band first: the students who need attention.
const segments: [Segment, string][] = [["all", "All students"], ...[...SCORE_BANDS].reverse().map((band): [Segment, string] => [band.id, band.label])];
const bandLabel = (band: ScoreBand | null) => SCORE_BANDS.find((entry) => entry.id === band)?.label ?? "No score yet";
const bandClass: Record<ScoreBand, string> = { EXCELLENT: s.bandExcellent, ON_TRACK: s.bandOnTrack, NEEDS_SUPPORT: s.bandNeedsSupport, AT_RISK: s.bandAtRisk };
/** "65–84%" for a band's stat card. */
function bandRange(id: ScoreBand) {
  const at = SCORE_BANDS.findIndex((band) => band.id === id);
  const above = SCORE_BANDS[at - 1];
  return above ? (SCORE_BANDS[at].min ? `${SCORE_BANDS[at].min}–${above.min - 1}%` : `below ${above.min}%`) : `${SCORE_BANDS[at].min}% and above`;
}
/** Students without a score stay last in either direction. */
const byScore = (a: number | null, b: number | null, highFirst: boolean) => a === null || b === null ? Number(a === null) - Number(b === null) : highFirst ? b - a : a - b;
const href = (base: string, cohort: string, key: string, id: string) => `${base}?${new URLSearchParams({ cohort, [key]: id })}`;

export function ProgressDashboard({ data, cohorts, base, initialCohort, zone, canReview }: { data: Data[]; cohorts: string[]; base: string; initialCohort: string; zone: string; canReview: boolean }) {
  const [cohort, setCohort] = useState(initialCohort);
  const [task, setTask] = useState("");
  const [status, setStatus] = useState("all");
  const [access, setAccess] = useState("all");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<Segment>("all");
  const [sort, setSort] = useState("name");
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [messageKind, setMessageKind] = useState<"REMINDER" | "APPRECIATION">("REMINDER");
  const [messageBody, setMessageBody] = useState("");
  const [messageStatus, setMessageStatus] = useState("");
  const [sending, setSending] = useState(false);
  const messageRequest = useRef<{ signature: string; key: string } | null>(null);
  // Marks added in the expanded rows, so scores and bands follow at once.
  const [marks, setMarks] = useState<Record<string, ProgressReview[]>>({});
  const scoped = useMemo(() => data.filter(d => !cohort || d.cohort === cohort), [data, cohort]);
  const tasks = useMemo(() => scoped.flatMap(d => d.tasks.filter(t => t.available).map(t => ({ ...t, cohort: d.cohort }))), [scoped]);
  const rows = useMemo(() => scoped.flatMap(d => {
    const available = d.tasks.filter(t => t.available);
    const submitted = new Set(d.submissions.map(e => `${e.studentId}:${e.taskId}`));
    const submissions = d.submissions.map(e => {
      const known = e.reviews ?? [];
      const added = (marks[e.id] ?? []).filter(review => !known.some(entry => entry.id === review.id));
      return { ...e, reviews: [...known, ...added] };
    });
    const byKey = new Map(submissions.map(e => [`${e.studentId}:${e.taskId}`, e]));
    return d.students.map(student => {
      const done = available.filter(t => submitted.has(`${student.id}:${t.id}`)).length;
      const percent = available.length ? Math.round(done * 100 / available.length) : null;
      // The expanded view also keeps work submitted to a task later withdrawn.
      const shown = d.tasks.filter(t => t.available || submitted.has(`${student.id}:${t.id}`));
      const score = studentScore({ tasks: d.tasks, submissions: submissions.filter(e => e.studentId === student.id), accessStart: student.accessStart });
      return { student, cohort: d.cohort, tasks: available, shown, byKey, submitted, done, percent, score };
    });
  }), [scoped, marks]);
  const filtered = useMemo(() => rows.filter(r => {
    const matchTask = !task || r.tasks.some(t => t.id === task);
    const taskSubmitted = task ? r.submitted.has(`${r.student.id}:${task}`) : r.done > 0;
    const q = search.trim().toLowerCase();
    return matchTask && (status === "all" || (status === "submitted" ? taskSubmitted : !taskSubmitted)) && access !== "inactive" &&
      (!q || `${r.student.fullName} ${r.student.email}`.toLowerCase().includes(q)) &&
      (!min || (r.percent !== null && r.percent >= Number(min))) && (!max || (r.percent !== null && r.percent <= Number(max))) &&
      (segment === "all" || r.score.band === segment);
  }).sort((a,b) => (sort === "score" || sort === "score-asc" ? byScore(a.score.percent, b.score.percent, sort === "score") : sort === "progress" ? (b.percent ?? -1) - (a.percent ?? -1) : sort === "submitted" ? b.done - a.done : 0) || a.student.fullName.localeCompare(b.student.fullName)), [rows, task, status, access, search, min, max, segment, sort]);
  const ids = filtered.map(r => `${r.cohort}:${r.student.id}`);
  const activeSelected = selected.filter(id => ids.includes(id));
  const selectedRows = filtered.filter(row => activeSelected.includes(`${row.cohort}:${row.student.id}`));
  const selectedCohorts = [...new Set(selectedRows.map(row => row.cohort))];
  const sendBroadcast = async () => {
    if (sending || !task || selectedCohorts.length !== 1 || !messageBody.trim()) return;
    const payload = { kind: messageKind, cohort: selectedCohorts[0], taskId: task, studentIds: selectedRows.map(row => row.student.id).sort(), body: messageBody.trim() };
    const signature = JSON.stringify(payload);
    if (!messageRequest.current || messageRequest.current.signature !== signature) messageRequest.current = { signature, key: crypto.randomUUID() };
    setSending(true); setMessageStatus("");
    try {
      const result = await fetch("/api/v1/message-broadcasts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, requestKey: messageRequest.current.key }) });
      const data = await result.json() as { sent?: number; skipped?: number; error?: string };
      if (!result.ok) throw new Error(data.error || "Could not send messages.");
      setMessageStatus(`${data.sent ?? 0} messages sent; ${data.skipped ?? 0} students did not match the task status.`);
      setSelected([]); setMessageBody(""); messageRequest.current = null;
    } catch (error) { setMessageStatus(error instanceof Error ? error.message : "Could not send messages."); }
    finally { setSending(false); }
  };
  const scores = rows.flatMap(r => r.score.percent === null ? [] : [r.score.percent]);
  const inBand = (band: ScoreBand) => rows.filter(r => r.score.band === band).length;
  const clear = () => { setCohort(""); setTask(""); setStatus("all"); setAccess("all"); setMin(""); setMax(""); setSearch(""); setSegment("all"); setSort("name"); setSelected([]); };
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(x => x !== id) : [...current, id]);
  const exportCsv = () => {
    const safe = (value: string | number) => { let text = String(value); if (/^[\s]*[=+@\-\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
    const lines = [["Name", "Email", "Cohort", "Progress %", "Submitted", "Available tasks", "Status", "Score %", "Band", "Course access", ...(task ? ["Selected task", "Task submission"] : [])], ...filtered.map(r => [r.student.fullName, r.student.email, r.cohort, r.percent ?? "", r.done, r.tasks.length, r.percent === null ? "No tasks" : r.done === 0 ? "Not started" : r.done === r.tasks.length ? "Fully submitted" : "In progress", r.score.percent ?? "", r.score.band ? bandLabel(r.score.band) : "", "Active", ...(task ? [r.tasks.find(t => t.id === task)?.title ?? "", r.submitted.has(`${r.student.id}:${task}`) ? "Submitted" : "Not submitted"] : [])])];
    const blob = new Blob(["\uFEFF" + lines.map(line => line.map(safe).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "student-progress.csv"; link.click(); URL.revokeObjectURL(url);
  };
  return <div className={s.dashboard}>
    <div className={s.overviewLabel}><span>COHORT OVERVIEW</span><span>{cohort || "All cohorts"} · {tasks.length} available tasks</span></div>
    <div className={s.stats}>
      <div><span>Total students</span><strong>{rows.length}</strong><small>With active course access</small></div>
      <div><span>Average score</span><strong>{scores.length ? `${Math.round(scores.reduce((n, score) => n + score, 0) / scores.length)}%` : "—"}</strong><small>From reviewed work</small></div>
      <div><span>On track</span><strong>{inBand("ON_TRACK")}</strong><small>Score {bandRange("ON_TRACK")}</small></div>
      <div><span>At risk</span><strong>{inBand("AT_RISK")}</strong><small>Score {bandRange("AT_RISK")}</small></div>
    </div>
    <section className={s.workspace} aria-label="Student progress dashboard">
      <div className={s.workspaceHead}><div><p className={s.kicker}>STUDENT ENGAGEMENT</p><h2>Progress at a glance</h2><p>Find students, review their work, and see who needs support.</p></div><button className={s.export} onClick={exportCsv}>↓ <span>Export CSV</span></button></div>
      <div className={s.segments} aria-label="Score bands">{segments.map(([value,label]) => <button key={value} type="button" aria-pressed={segment === value} className={segment === value ? s.segmentActive : ""} onClick={() => setSegment(value)}>{label}</button>)}</div>
      <div className={s.filterGrid}>
        <label className={s.searchField}>Search students<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or email" /></label>
        <label>Cohort<select value={cohort} onChange={e => { setCohort(e.target.value); setTask(""); setSelected([]); }}><option value="">All cohorts</option>{cohorts.map(c => <option key={c}>{c}</option>)}</select></label>
        <label>Task<select value={task} onChange={e => setTask(e.target.value)}><option value="">All tasks</option>{tasks.map(t => <option key={`${t.cohort}:${t.id}`} value={t.id}>{t.title} · {t.cohort}</option>)}</select></label>
        <label>Submission<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">Any status</option><option value="submitted">Submitted</option><option value="pending">Not submitted</option></select></label>
        <label>Course access<select value={access} onChange={e => setAccess(e.target.value)}><option value="all">All access</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label>Progress from %<input type="number" min="0" max="100" value={min} onChange={e => setMin(e.target.value)} placeholder="0" /></label>
        <label>Progress to %<input type="number" min="0" max="100" value={max} onChange={e => setMax(e.target.value)} placeholder="100" /></label>
        <label>Sort by<select value={sort} onChange={e => setSort(e.target.value)}><option value="name">Name, A–Z</option><option value="score">Score, high to low</option><option value="score-asc">Score, low to high</option><option value="progress">Progress, high to low</option><option value="submitted">Submitted, high to low</option></select></label>
      </div>
      <div className={s.resultBar}><p aria-live="polite"><strong>{filtered.length}</strong> {filtered.length === 1 ? "student" : "students"} shown <span>· {rows.length} in cohort view</span></p><button onClick={clear}>Clear filters</button></div>
      <p className={s.accessNote}>Only students with current course access appear in this roster.{!task && status !== "all" ? " Submission status applies to any available task; select a task for its status." : ""}</p>
      {activeSelected.length > 0 && <div className={s.broadcastPanel}>
        <div className={s.selectionBar}><strong>{activeSelected.length} selected</strong><span>Send a private message to each student</span><button onClick={() => setSelected([])} disabled={sending}>Clear selection</button></div>
        <div className={s.broadcastForm}><label>Message type<select value={messageKind} onChange={e => setMessageKind(e.target.value as "REMINDER" | "APPRECIATION")} disabled={sending}><option value="REMINDER">Reminder to non-submitters</option><option value="APPRECIATION">Appreciation to submitters</option></select></label><label>Message<textarea value={messageBody} maxLength={20000} onChange={e => setMessageBody(e.target.value)} disabled={sending} placeholder="Write your message to the selected students" /></label><p>{!task ? "Select a task above to send a message." : selectedCohorts.length !== 1 ? "Select students from one cohort at a time." : "Only students matching this task’s submission status will receive it."}</p><button type="button" onClick={sendBroadcast} disabled={sending || !task || selectedCohorts.length !== 1 || !messageBody.trim() || selectedRows.length > 100}>{sending ? "Sending…" : "Send messages"}</button>{selectedRows.length > 100 && <p>Select no more than 100 students at a time.</p>}</div>
      </div>}
      {messageStatus && <p className={s.messageStatus} role="status">{messageStatus}</p>}
      <div className={s.tableWrap}><table className={s.dashboardTable}><thead><tr><th><input type="checkbox" aria-label="Select all shown students" checked={ids.length > 0 && activeSelected.length === ids.length} onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...ids])] : selected.filter(id => !ids.includes(id)))} /></th><th>Student</th><th>Cohort</th><th>Progress</th><th>Submitted</th><th>Status</th><th aria-sort={sort === "score" ? "descending" : sort === "score-asc" ? "ascending" : undefined}><button type="button" className={s.sortButton} onClick={() => setSort(sort === "score" ? "score-asc" : "score")}>Score % <span aria-hidden="true">{sort === "score" ? "↓" : sort === "score-asc" ? "↑" : "↕"}</span></button></th><th>Band</th><th>Access</th><th><span className={s.srOnly}>Details</span></th></tr></thead><tbody>
        {filtered.map(r => { const id = `${r.cohort}:${r.student.id}`; const open = expanded.includes(id); const label = r.percent === null ? "No tasks" : r.done === 0 ? "Not started" : r.done === r.tasks.length ? "Fully submitted" : "In progress"; const panelId = `tasks-${id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
          const mine = r.shown.map(t => r.byKey.get(`${r.student.id}:${t.id}`)).filter(Boolean);
          const reviewed = mine.filter(entry => entry && entry.reviews.length > 0).length;
          return <Fragment key={id}><tr className={`${s.studentRow}${open ? ` ${s.studentRowOpen}` : ""}`}>
          <td className={s.checkCell}><input type="checkbox" aria-label={`Select ${r.student.fullName}`} checked={selected.includes(id)} onChange={() => toggle(id)} /></td>
          <td className={s.studentCell}><div className={s.avatar}>{r.student.fullName.trim().charAt(0).toUpperCase()}</div><div><Link href={href(base, r.cohort, "student", r.student.id)}>{r.student.fullName}</Link><small>{r.student.email}</small></div></td>
          <td data-label="Cohort">{r.cohort}</td><td data-label="Progress"><div className={s.progressValue}><strong>{r.percent === null ? "—" : `${r.percent}%`}</strong><div className={s.track}><i style={{ width: `${r.percent ?? 0}%` }} /></div></div></td><td data-label="Submitted">{r.done} / {r.tasks.length}</td><td data-label="Status"><span className={`${s.pill} ${r.tasks.length > 0 && r.done === r.tasks.length ? s.submitted : r.tasks.length > 0 && r.done === 0 ? s.pending : s.neutral}`}>{label}</span></td><td data-label="Score %"><strong>{r.score.percent === null ? "—" : `${r.score.percent}%`}</strong></td><td data-label="Band"><span className={`${s.pill} ${r.score.band ? bandClass[r.score.band] : s.neutral}`}>{bandLabel(r.score.band)}</span></td><td data-label="Access"><span className={s.accessPill}>● Active</span></td><td className={s.expandCell}><button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setExpanded(current => open ? current.filter(x => x !== id) : [...current, id])}>{open ? "Hide tasks" : "View tasks"} <span aria-hidden="true">{open ? "−" : "+"}</span></button></td>
        </tr>
        {open && <tr className={s.expandRow}><td colSpan={10}><div id={panelId} className={s.expandPanel} role="region" aria-label={`Tasks for ${r.student.fullName}`}>
          <div className={s.expandHead}><p><strong>{r.student.fullName}</strong> · {r.done} of {r.tasks.length} submitted · {reviewed} of {mine.length} reviewed</p><Link href={href(base, r.cohort, "student", r.student.id)}>Open full review page →</Link></div>
          {r.shown.length ? <div className={s.taskStack}>{r.shown.map(t => <TaskCard key={t.id} title={t.title} href={href(base, r.cohort, "task", t.id)} subtitle={`${t.classTitle}${t.available ? "" : " · No longer available to students"}`} submission={r.byKey.get(`${r.student.id}:${t.id}`)} zone={zone} canReview={canReview} onReviewed={(submissionId, review) => setMarks(current => ({ ...current, [submissionId]: [...(current[submissionId] ?? []), review] }))} />)}</div> : <p className={s.reviewNone}>No available tasks.</p>}
        </div></td></tr>}
        </Fragment>; })}</tbody></table>{!filtered.length && <div className={s.noResults}><strong>No students found</strong><p>Try adjusting your filters or search.</p><button onClick={clear}>Clear filters</button></div>}</div>
    </section>
  </div>;
}
