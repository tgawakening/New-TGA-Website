/**
 * Student scoring: every tunable value in one place (weights, band thresholds
 * and the reviewer's anchor text). Pure and client-safe.
 */

/** Points multiplier per scoring type. The keys match the TaskScoreType enum
 * in prisma/schema.prisma (LmsTask.scoreType). */
export const SCORE_WEIGHTS = { NOTES: 1, CLASS_TASK: 2, WEEKLY: 3, MONTHLY: 5 } as const;
export type ScoreType = keyof typeof SCORE_WEIGHTS;
export const SCORE_TYPES = Object.keys(SCORE_WEIGHTS) as ScoreType[];
export const DEFAULT_SCORE_TYPE: ScoreType = "CLASS_TASK";
export const SCORE_TYPE_LABELS: Record<ScoreType, string> = {
  NOTES: "Notes",
  CLASS_TASK: "Class task",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
};

/** What a reviewer chooses from, lowest first. */
export const SCORE_ANCHORS = [
  { score: 0, label: "Missing", description: "Nothing submitted" },
  { score: 1, label: "Attempted", description: "Submitted but minimal, incomplete or mostly copied" },
  { score: 2, label: "Solid", description: "Complete and correct, in their own words" },
  { score: 3, label: "Distinction", description: "Correct with real depth: reflection, cross-reference or insight" },
] as const;
export const MAX_QUALITY_SCORE = 3;
/** This score needs a one-line reason (scoreNote). */
export const SCORE_NEEDING_NOTE = 3;
/** The column is VARCHAR(300). */
export const SCORE_NOTE_MAX = 300;

/** Highest band first; a student is in the first band whose `min` they reach.
 * The last band must start at 0. */
export const SCORE_BANDS = [
  { id: "EXCELLENT", label: "Excellent", min: 85 },
  { id: "ON_TRACK", label: "On track", min: 65 },
  { id: "NEEDS_SUPPORT", label: "Needs support", min: 40 },
  { id: "AT_RISK", label: "At risk", min: 0 },
] as const;
export type ScoreBand = (typeof SCORE_BANDS)[number]["id"];
