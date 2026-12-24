"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import s from "./progress.module.css";
import { currentQualityScore } from "@/lib/scoring/score";
import { Reviews, scoreText, SubmissionBody, type ProgressReview, type ProgressSubmission } from "./task-card";

export type TaskReviewEntry = {
  student: { id: string; fullName: string; email: string };
  submission?: ProgressSubmission;
  /** Whether the viewer may review this student. */
  canReview: boolean;
};

/** One task's submissions as a review workspace: a rail of the task's students
 * (submitted / review status) and the selected student's work with the
 * review-mark control pinned below it. Arrow Up / Down, Home and End move
 * through the rail. Data comes from the server component as props. */
export function TaskReview({
  entries,
  zone,
  studentHref,
}: {
  entries: TaskReviewEntry[];
  zone: string;
  /** Student id -> that student's all-tasks page. */
  studentHref: Record<string, string>;
}) {
  // Review marks per submission, so a new mark updates the rail and counters.
  const [marks, setMarks] = useState<Record<string, ProgressReview[]>>(() =>
    Object.fromEntries(entries.flatMap((entry) => (entry.submission ? [[entry.submission.id, entry.submission.reviews]] : []))),
  );
  const isReviewed = (entry: TaskReviewEntry) => Boolean(entry.submission && marks[entry.submission.id]?.length);
  const scoreLabel = (entry: TaskReviewEntry) => {
    const score = entry.submission ? currentQualityScore(marks[entry.submission.id] ?? []) : null;
    return score === null ? "Not scored" : `Score ${scoreText(score)}`;
  };
  const [onlyUnreviewed, setOnlyUnreviewed] = useState(false);
  const [selectedId, setSelectedId] = useState(
    () => (entries.find((entry) => entry.submission && !entry.submission.reviews.length) ?? entries.find((entry) => entry.submission) ?? entries[0])?.student.id ?? "",
  );
  const options = useRef(new Map<string, HTMLLIElement>());

  const submitted = entries.filter((entry) => entry.submission).length;
  const reviewed = entries.filter(isReviewed).length;
  // The selected student stays listed after their mark, so its confirmation stays in view.
  const visible = entries.filter((entry) => !onlyUnreviewed || (entry.submission && !isReviewed(entry)) || entry.student.id === selectedId);
  const selected = visible.find((entry) => entry.student.id === selectedId) ?? visible[0];

  function select(id: string, focus = false) {
    setSelectedId(id);
    if (focus) options.current.get(id)?.focus();
  }
  function onRailKey(event: KeyboardEvent<HTMLUListElement>) {
    if (!visible.length) return;
    const at = Math.max(0, visible.findIndex((entry) => entry.student.id === selected?.student.id));
    const next =
      event.key === "ArrowDown" ? Math.min(visible.length - 1, at + 1)
      : event.key === "ArrowUp" ? Math.max(0, at - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? visible.length - 1
      : null;
    if (next === null) return;
    event.preventDefault();
    select(visible[next].student.id, true);
  }

  const submission = selected?.submission;
  const selectedReviewed = selected ? isReviewed(selected) : false;
  return (
    <div className={s.review}>
      <dl className={s.reviewCounters}>
        <div><dt>Submitted</dt><dd>{submitted}<small> / {entries.length}</small></dd></div>
        <div><dt>Reviewed</dt><dd>{reviewed}</dd></div>
        <div><dt>Pending review</dt><dd>{submitted - reviewed}</dd></div>
      </dl>
      <div className={s.reviewLayout}>
        <aside className={s.rail} aria-label="Students for this task">
          <label className={s.railFilter}>
            <input type="checkbox" checked={onlyUnreviewed} onChange={(event) => setOnlyUnreviewed(event.target.checked)} />
            Only unreviewed submissions
          </label>
          {visible.length ? (
            <ul className={s.railList} role="listbox" aria-label="Students" onKeyDown={onRailKey}>
              {visible.map((entry) => {
                const active = entry.student.id === selected?.student.id;
                const done = isReviewed(entry);
                return (
                  <li
                    key={entry.student.id}
                    id={`rail-${entry.student.id}`}
                    ref={(element) => {
                      if (element) options.current.set(entry.student.id, element);
                      else options.current.delete(entry.student.id);
                    }}
                    role="option"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    className={`${s.railItem}${active ? ` ${s.railItemActive}` : ""}`}
                    onClick={() => select(entry.student.id)}
                  >
                    <span className={s.railName}>{entry.student.fullName}</span>
                    <span className={s.railPills}>
                      <span className={`${s.pill} ${entry.submission ? s.submitted : s.pending}`}>{entry.submission ? "Submitted" : "Not submitted"}</span>
                      {entry.submission && <span className={`${s.pill} ${done ? s.reviewed : s.neutral}`}>{done ? "Reviewed" : "Not reviewed"}</span>}
                      {done && <span className={`${s.pill} ${s.neutral}`}>{scoreLabel(entry)}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={s.reviewNone}>{entries.length ? "Every submission has been reviewed." : "No currently enrolled students in this cohort."}</p>
          )}
          {visible.length > 1 && <p className={s.railHint}>Use ↑ and ↓ to move between students.</p>}
        </aside>
        <section className={s.reviewPane} aria-label={selected ? `${selected.student.fullName}'s submission` : "Submission"}>
          {selected ? (
            <>
              <div className={s.reviewPaneBody}>
                <header className={s.taskCardHead}>
                  <div className={s.taskCardTitle}>
                    <h3><Link href={studentHref[selected.student.id]}>{selected.student.fullName}</Link></h3>
                    <p>{selected.student.email}</p>
                  </div>
                  <div className={s.taskBadges}>
                    <span className={`${s.pill} ${submission ? s.submitted : s.pending}`}>{submission ? "Submitted" : "Not submitted"}</span>
                    {submission && <span className={`${s.pill} ${selectedReviewed ? s.reviewed : s.neutral}`}>{selectedReviewed ? "Reviewed" : "Not reviewed"}</span>}
                    {selectedReviewed && <span className={`${s.pill} ${s.neutral}`}>{scoreLabel(selected)}</span>}
                  </div>
                </header>
                {submission ? <SubmissionBody submission={submission} zone={zone} /> : <p className={s.reviewNone}>No submission yet.</p>}
              </div>
              {submission && (
                <div className={s.reviewPaneFoot}>
                  <Reviews
                    key={submission.id}
                    submissionId={submission.id}
                    initial={marks[submission.id] ?? []}
                    zone={zone}
                    canReview={selected.canReview}
                    onAdded={(review) => setMarks((current) => ({ ...current, [submission.id]: [...(current[submission.id] ?? []), review] }))}
                  />
                </div>
              )}
            </>
          ) : (
            <p className={s.reviewNone}>Choose a student.</p>
          )}
        </section>
      </div>
    </div>
  );
}
