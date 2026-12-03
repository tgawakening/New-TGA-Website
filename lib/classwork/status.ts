import { z } from "zod";
import type { TaskStatus } from "@/lib/today/types";

/* The classwork review workflow. Every value lives in a plain String column
 * (no enum, no CHECK); this file is the single place they are defined and
 * validated. Pure and client-safe.
 *
 *   SUBMITTED -> IN_REVIEW -> REVIEWED (outcome COMPLETE)
 *                          -> RETURNED_FOR_REVISION (outcome REVISE)
 *   REVIEWED | RETURNED_FOR_REVISION --"Return to students"--> RELEASED
 *   RELEASED + REVISE --student resubmits--> SUBMITTED (a new cycle)
 *
 * A row written before Phase 3 has status null and reads as SUBMITTED. */

export const SubmissionStatus = z.enum(["SUBMITTED", "IN_REVIEW", "REVIEWED", "RETURNED_FOR_REVISION", "RELEASED"]);
export type SubmissionStatus = z.infer<typeof SubmissionStatus>;

export const ReviewOutcome = z.enum(["COMPLETE", "REVISE"]);
export type ReviewOutcome = z.infer<typeof ReviewOutcome>;

export const TaskType = z.enum(["notes", "reflection", "worksheet", "drawing"]);
export type TaskType = z.infer<typeof TaskType>;

export const AnnotationType = z.enum(["pin", "highlight", "pen", "text"]);
export type AnnotationType = z.infer<typeof AnnotationType>;

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  notes: "Notes",
  reflection: "Reflection",
  worksheet: "Worksheet",
  drawing: "Drawing",
};

export function parseStatus(value: unknown): SubmissionStatus {
  const parsed = SubmissionStatus.safeParse(value);
  return parsed.success ? parsed.data : "SUBMITTED";
}

export function parseOutcome(value: unknown): ReviewOutcome | null {
  const parsed = ReviewOutcome.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseTaskType(value: unknown): TaskType | null {
  const parsed = TaskType.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Still waiting for a teacher: counts towards "To review" and the queue. */
export const UNREVIEWED: readonly SubmissionStatus[] = ["SUBMITTED", "IN_REVIEW"];
/** Decided but not yet sent back to the student. */
export const READY_TO_RELEASE: readonly SubmissionStatus[] = ["REVIEWED", "RETURNED_FOR_REVISION"];

export function isUnreviewed(status: unknown) {
  return UNREVIEWED.includes(parseStatus(status));
}

/** The chip a STUDENT sees. Feedback is invisible until released. */
export function studentChip(row: { status: unknown; reviewOutcome: unknown } | null): TaskStatus {
  if (!row) return "not_started";
  if (parseStatus(row.status) !== "RELEASED") return "submitted";
  return parseOutcome(row.reviewOutcome) === "REVISE" ? "needs_another_try" : "reviewed";
}

/** Whether the student may (re)submit now. Locked while a teacher is reviewing. */
export function studentMaySubmit(row: { status: unknown; reviewOutcome: unknown } | null) {
  if (!row) return true;
  const status = parseStatus(row.status);
  if (status === "SUBMITTED") return true;
  return status === "RELEASED" && parseOutcome(row.reviewOutcome) === "REVISE";
}

/** Labels staff see, in workflow order. */
export const STAFF_STATUS_LABEL: Record<SubmissionStatus, string> = {
  SUBMITTED: "Submitted",
  IN_REVIEW: "In review",
  REVIEWED: "Reviewed",
  RETURNED_FOR_REVISION: "Needs another try",
  RELEASED: "Returned to student",
};

/** Rubric levels: 3 or 4 child-friendly tiers. */
export const RubricLevels = z
  .array(z.object({ level: z.number().int().min(1).max(4), label: z.string().min(1).max(40), emoji: z.string().min(1).max(8), descriptor: z.string().min(1).max(200) }))
  .min(3)
  .max(4);
export type RubricLevels = z.infer<typeof RubricLevels>;

export const DEFAULT_RUBRIC: RubricLevels = [
  { level: 1, label: "Just starting", emoji: "🌱", descriptor: "You have made a start. Keep going, and ask if you are stuck." },
  { level: 2, label: "Getting there", emoji: "🌿", descriptor: "Good effort. A few parts need another look." },
  { level: 3, label: "Got it", emoji: "⭐", descriptor: "You understood the lesson and showed it clearly." },
  { level: 4, label: "Shining", emoji: "🌟", descriptor: "Excellent work that goes beyond what was asked." },
];

/** Canned comments offered to every reviewer, before their own saved ones. */
export const DEFAULT_COMMENT_BANK = [
  "Well done! You clearly listened carefully in class.",
  "Lovely, careful handwriting. Mā shāʾ Allāh!",
  "Great reflection. Can you add one example from the story?",
  "Please look again at the question and answer every part.",
  "You are nearly there. Try adding a little more detail.",
  "Thank you for working so hard on this.",
];
