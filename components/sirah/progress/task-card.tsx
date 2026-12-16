"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import s from "./progress.module.css";

export type ProgressReview = {
  id: string;
  reviewerName: string;
  reviewerRole: string;
  comment: string | null;
  reviewedAt: Date | string;
};
export type ProgressSubmission = {
  id: string;
  answer: string;
  link: string | null;
  submittedAt: Date | string;
  attachments: { id: string; filename: string }[];
  reviews: ProgressReview[];
};

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  MANAGER: "Manager",
  COMMUNITY_LEAD: "Community Lead",
};
const COMMENT_MAX = 1000;

/** One date format for the whole page, in the viewer's zone (same on the
 * server and in the browser, so nothing shifts after hydration). */
export function formatProgressDate(value: Date | string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(value));
}

function Reviews({ submissionId, initial, zone, canReview }: { submissionId: string; initial: ProgressReview[]; zone: string; canReview: boolean }) {
  const [reviews, setReviews] = useState(initial);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/sirah/progress-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId, comment: comment.trim() || undefined }),
      });
      const result = (await response.json().catch(() => ({}))) as { review?: ProgressReview; error?: string };
      if (!response.ok || !result.review) throw new Error(result.error || "Could not save the review.");
      setReviews((current) => [...current, result.review!]);
      setComment("");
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
              {review.comment && <p className={s.reviewComment}>{review.comment}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className={s.reviewNone}>Not reviewed yet.</p>
      )}
      {canReview && (
        <form className={s.reviewForm} onSubmit={submit}>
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
            {busy ? "Saving…" : reviews.length ? "Add review" : "Mark reviewed"}
          </button>
          {error && <p className={s.reviewError} role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}

/** A task (or, on a task's page, a student) as a stacked card: title, status,
 * submission date, the full answer, files, and the staff review marks. */
export function TaskCard({
  title,
  href,
  subtitle,
  submission,
  zone,
  canReview,
}: {
  title: string;
  href?: string;
  subtitle?: string;
  submission?: ProgressSubmission;
  zone: string;
  canReview: boolean;
}) {
  const reviewed = Boolean(submission?.reviews.length);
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
        </div>
      </header>
      {submission ? (
        <>
          <p className={s.submittedAt}>
            Submitted <time dateTime={new Date(submission.submittedAt).toISOString()}>{formatProgressDate(submission.submittedAt, zone)}</time>
          </p>
          {submission.answer.trim() ? (
            <div className={s.answer}>{submission.answer}</div>
          ) : (
            <p className={s.reviewNone}>No written answer.</p>
          )}
          {submission.link && (
            <p className={s.taskLink}>
              <a href={submission.link} target="_blank" rel="noopener noreferrer">Open the Google Docs link</a>
            </p>
          )}
          {submission.attachments.length > 0 && (
            <ul className={s.files}>
              {submission.attachments.map((file) => (
                <li key={file.id}>
                  <a href={`/api/sirah/tasks/attachments/${encodeURIComponent(file.id)}`}>{file.filename}</a>
                </li>
              ))}
            </ul>
          )}
          <Reviews submissionId={submission.id} initial={submission.reviews} zone={zone} canReview={canReview} />
        </>
      ) : (
        <p className={s.reviewNone}>No submission yet.</p>
      )}
    </article>
  );
}
