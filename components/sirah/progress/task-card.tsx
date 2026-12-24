"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import s from "./progress.module.css";
import { REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { MAX_QUALITY_SCORE, SCORE_ANCHORS, SCORE_NEEDING_NOTE, SCORE_NOTE_MAX } from "@/lib/scoring/config";
import { currentQualityScore } from "@/lib/scoring/score";
import { AttachmentTiles, type ProgressAttachment } from "./attachment-viewer";

export type ProgressReview = {
  id: string;
  reviewerName: string;
  reviewerRole: string;
  comment: string | null;
  qualityScore: number | null;
  scoreNote: string | null;
  reviewedAt: Date | string;
};
export type ProgressSubmission = {
  id: string;
  answer: string;
  link: string | null;
  submittedAt: Date | string;
  attachments: ProgressAttachment[];
  reviews: ProgressReview[];
};

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  REVIEW_LEAD: REVIEW_LEAD_LABEL,
  MANAGER: "Manager",
  COMMUNITY_LEAD: "Community Lead",
};
const COMMENT_MAX = 1000;

/** One date format for the whole page, in the viewer's zone (same on the
 * server and in the browser, so nothing shifts after hydration). */
export function formatProgressDate(value: Date | string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(value));
}

export const scoreText = (score: number) => `${score}/${MAX_QUALITY_SCORE} ${SCORE_ANCHORS.find((anchor) => anchor.score === score)?.label ?? ""}`.trim();

/** The review-mark control: the running list of marks and, for staff, the
 * 0-3 score with the "Mark reviewed" form. `onAdded` lets a parent (the task review rail) follow
 * new marks. */
export function Reviews({ submissionId, initial, zone, canReview, onAdded }: { submissionId: string; initial: ProgressReview[]; zone: string; canReview: boolean; onAdded?: (review: ProgressReview) => void }) {
  const [reviews, setReviews] = useState(initial);
  const [comment, setComment] = useState("");
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const fieldId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (score === SCORE_NEEDING_NOTE && !note.trim()) return setError(`Give a one-line reason for a score of ${SCORE_NEEDING_NOTE}.`);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/sirah/progress-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId, comment: comment.trim() || undefined, ...(score === null ? {} : { qualityScore: score }), ...(score === SCORE_NEEDING_NOTE ? { scoreNote: note.trim() } : {}) }),
      });
      const result = (await response.json().catch(() => ({}))) as { review?: ProgressReview; error?: string };
      if (!response.ok || !result.review) throw new Error(result.error || "Could not save the review.");
      const review = result.review;
      setReviews((current) => [...current, review]);
      onAdded?.(review);
      setComment("");
      setScore(null);
      setNote("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the review.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.reviewBlock}>
      {reviews.length > 0 ? (
        <ol className={s.reviewList} aria-label="Staff reviews">
          {reviews.map((review) => (
            <li key={review.id}>
              <p className={s.reviewMeta}>
                <span className={s.reviewTick} aria-hidden="true">✓</span>
                Reviewed by <strong>{review.reviewerName}</strong>
                {ROLE_LABELS[review.reviewerRole] ? ` (${ROLE_LABELS[review.reviewerRole]})` : ""} ·{" "}
                <time dateTime={new Date(review.reviewedAt).toISOString()}>{formatProgressDate(review.reviewedAt, zone)}</time>
              </p>
              {review.qualityScore !== null && review.qualityScore !== undefined && (
                <p className={s.reviewScore}><strong>Score {scoreText(review.qualityScore)}</strong>{review.scoreNote ? `: ${review.scoreNote}` : ""}</p>
              )}
              {review.comment && <p className={s.reviewComment}>{review.comment}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className={s.reviewNone}>Not reviewed yet.</p>
      )}
      {canReview && (
        <form className={s.reviewForm} onSubmit={submit}>
          <fieldset className={s.scoreField} disabled={busy}>
            <legend>Quality score</legend>
            <div className={s.scoreOptions}>
              {SCORE_ANCHORS.map((anchor) => (
                <label key={anchor.score} className={s.scoreOption}>
                  <input type="radio" name={`${fieldId}-score`} value={anchor.score} checked={score === anchor.score} onChange={() => { setScore(anchor.score); setError(""); }} />
                  <span><strong>{anchor.score} {anchor.label}</strong><small>{anchor.description}</small></span>
                </label>
              ))}
            </div>
            {score !== null && <button type="button" className={s.scoreClear} onClick={() => setScore(null)}>Clear score</button>}
          </fieldset>
          {score === SCORE_NEEDING_NOTE && (
            <label>
              <span>Reason for {SCORE_NEEDING_NOTE} (required)</span>
              <input type="text" required value={note} maxLength={SCORE_NOTE_MAX} disabled={busy} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Linked the lesson to an earlier event unprompted" />
            </label>
          )}
          <label>
            <span>Comment (optional)</span>
            <textarea
              value={comment}
              maxLength={COMMENT_MAX}
              rows={2}
              disabled={busy}
              onChange={(event) => setComment(event.target.value)}
              placeholder="e.g. Good reflection; follow up on the second question"
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : score !== null ? "Save score and mark reviewed" : reviews.length ? "Add review" : "Mark reviewed"}
          </button>
          {error && <p className={s.reviewError} role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}

/** A submission's content in two labelled parts: the written response (with
 * the submitted link) and the attachments. An empty part is left out. */
export function SubmissionBody({ submission, zone }: { submission: ProgressSubmission; zone: string }) {
  const answer = submission.answer.trim() ? submission.answer : "";
  return (
    <>
      <p className={s.submittedAt}>
        Submitted <time dateTime={new Date(submission.submittedAt).toISOString()}>{formatProgressDate(submission.submittedAt, zone)}</time>
      </p>
      {(answer || submission.link) && (
        <section className={s.submissionPart} aria-label="Written response">
          <h4 className={s.partLabel}>Written response</h4>
          {answer && <div className={s.answer}>{answer}</div>}
          {submission.link && (
            <p className={s.taskLink}>
              <a href={submission.link} target="_blank" rel="noopener noreferrer">Open the submitted link</a>
            </p>
          )}
        </section>
      )}
      {submission.attachments.length > 0 && (
        <section className={s.submissionPart} aria-label="Attachments">
          <h4 className={s.partLabel}>Attachments ({submission.attachments.length})</h4>
          <AttachmentTiles files={submission.attachments} />
        </section>
      )}
      {!answer && !submission.link && !submission.attachments.length && <p className={s.reviewNone}>The submission is empty.</p>}
    </>
  );
}

/** A task (or, on a task's page, a student) as a stacked card: title, status,
 * submission date, the written response, attachment previews, and the staff
 * review marks. */
export function TaskCard({
  title,
  href,
  subtitle,
  submission,
  zone,
  canReview,
  onReviewed,
}: {
  title: string;
  href?: string;
  subtitle?: string;
  submission?: ProgressSubmission;
  zone: string;
  canReview: boolean;
  /** Lets the roster follow new marks. */
  onReviewed?: (submissionId: string, review: ProgressReview) => void;
}) {
  // Marks added here update the badges at once.
  const [added, setAdded] = useState<ProgressReview[]>([]);
  const known = submission?.reviews ?? [];
  const reviews = [...known, ...added.filter((review) => !known.some((entry) => entry.id === review.id))];
  const reviewed = reviews.length > 0;
  const score = currentQualityScore(reviews);
  return (
    <article className={s.taskCard}>
      <header className={s.taskCardHead}>
        <div className={s.taskCardTitle}>
          <h3>{href ? <Link href={href}>{title}</Link> : title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className={s.taskBadges}>
          <span className={`${s.pill} ${submission ? s.submitted : s.pending}`}>{submission ? "Submitted" : "Not submitted"}</span>
          {submission && <span className={`${s.pill} ${reviewed ? s.reviewed : s.neutral}`}>{reviewed ? "Reviewed" : "Not reviewed"}</span>}
          {reviewed && <span className={`${s.pill} ${s.neutral}`}>{score === null ? "Not scored" : `Score ${scoreText(score)}`}</span>}
        </div>
      </header>
      {submission ? (
        <>
          <SubmissionBody submission={submission} zone={zone} />
          <Reviews submissionId={submission.id} initial={submission.reviews} zone={zone} canReview={canReview} onAdded={(review) => { setAdded((current) => [...current, review]); onReviewed?.(submission.id, review); }} />
        </>
      ) : (
        <p className={s.reviewNone}>No submission yet.</p>
      )}
    </article>
  );
}
