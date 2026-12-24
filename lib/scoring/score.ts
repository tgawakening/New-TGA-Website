import { DEFAULT_SCORE_TYPE, MAX_QUALITY_SCORE, SCORE_BANDS, SCORE_TYPES, SCORE_WEIGHTS, type ScoreBand, type ScoreType } from "./config";

/** Student score rollup. Pure and client-safe, so the roster, and later
 * leaderboards or snapshots, share one calculation. */

type When = Date | string;
export type ScoreTask = { id: string; scoreType: ScoreType; publishedAt: When | null; /** Visible to students now. */ available: boolean };
export type ScoredReview = { qualityScore: number | null };
export type StudentScore = { earned: number; available: number; /** Null (shown as a dash) when nothing was available. */ percent: number | null; band: ScoreBand | null };

export function parseScoreType(value: unknown): ScoreType {
  return SCORE_TYPES.find((type) => type === value) ?? DEFAULT_SCORE_TYPE;
}

export function submissionPoints(qualityScore: number, type: ScoreType) {
  return qualityScore * SCORE_WEIGHTS[type];
}

/** Reviews are a running list, oldest first: the latest one carrying a score
 * is the submission's score. A later comment-only review leaves it in place. */
export function currentQualityScore(reviews: readonly ScoredReview[]): number | null {
  for (let i = reviews.length - 1; i >= 0; i--) {
    const score = reviews[i].qualityScore;
    if (score !== null && score !== undefined) return score;
  }
  return null;
}

export function scoreBand(percent: number | null): ScoreBand | null {
  if (percent === null) return null;
  return (SCORE_BANDS.find((band) => percent >= band.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1]).id;
}

/** Whether a task was released while the student had course access. An unknown
 * start date counts every released task. */
export function releasedDuringEnrolment(task: ScoreTask, accessStart: When | null) {
  if (!task.available || !task.publishedAt) return false;
  return !accessStart || new Date(task.publishedAt).getTime() >= new Date(accessStart).getTime();
}

/**
 * earned: points over every scored submission. available: the most points on
 * offer from tasks released during the student's enrolment, so a late joiner is
 * not charged for earlier ones. Earlier work they catch up on still earns
 * points, which is why the percentage is capped at 100.
 * A student with tasks but no submissions has 0%, the lowest band.
 */
export function studentScore(input: {
  tasks: readonly ScoreTask[];
  submissions: readonly { taskId: string; reviews: readonly ScoredReview[] }[];
  accessStart: When | null;
}): StudentScore {
  const tasks = new Map(input.tasks.map((task) => [task.id, task]));
  let earned = 0;
  for (const submission of input.submissions) {
    const task = tasks.get(submission.taskId);
    if (task) earned += submissionPoints(currentQualityScore(submission.reviews) ?? 0, task.scoreType);
  }
  let available = 0;
  for (const task of input.tasks)
    if (releasedDuringEnrolment(task, input.accessStart)) available += submissionPoints(MAX_QUALITY_SCORE, task.scoreType);
  const percent = available ? Math.min(100, Math.round((earned / available) * 100)) : null;
  return { earned, available, percent, band: scoreBand(percent) };
}
