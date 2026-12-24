/**
 * Student score rollup (lib/scoring): points, bands, the dash when nothing was
 * available, and late joiners.
 *   npm run test:student-scoring
 */
import assert from "node:assert/strict";
import test from "node:test";
import { SCORE_ANCHORS, SCORE_BANDS, SCORE_WEIGHTS, type ScoreType } from "../lib/scoring/config";
import { currentQualityScore, parseScoreType, scoreBand, studentScore, type ScoreTask } from "../lib/scoring/score";

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
const task = (id: string, scoreType: ScoreType, publishedAt: Date | null = day(10), available = true): ScoreTask => ({ id, scoreType, publishedAt, available });
const scored = (taskId: string, ...scores: (number | null)[]) => ({ taskId, reviews: scores.map((qualityScore) => ({ qualityScore })) });
const start = day(1);

test("config: the agreed weights and four anchors, with a lowest band from 0", () => {
  assert.deepEqual(SCORE_WEIGHTS, { NOTES: 1, CLASS_TASK: 2, WEEKLY: 3, MONTHLY: 5 });
  assert.deepEqual(SCORE_ANCHORS.map((anchor) => anchor.score), [0, 1, 2, 3]);
  assert.equal(SCORE_BANDS.at(-1)?.min, 0);
});

test("earned is score x weight; available is 3 x weight over every released task", () => {
  const tasks = [task("n", "NOTES"), task("c", "CLASS_TASK"), task("w", "WEEKLY"), task("m", "MONTHLY")];
  const result = studentScore({ tasks, accessStart: start, submissions: [scored("n", 3), scored("c", 2), scored("m", 1)] });
  // 3x1 + 2x2 + 1x5 = 12 of 3x(1+2+3+5) = 33.
  assert.deepEqual(result, { earned: 12, available: 33, percent: 36, band: "AT_RISK" });
});

test("unreviewed and unscored work earns nothing; the latest score counts, not the sum", () => {
  const tasks = [task("a", "CLASS_TASK"), task("b", "CLASS_TASK"), task("c", "CLASS_TASK")];
  const result = studentScore({ tasks, accessStart: start, submissions: [scored("a"), scored("b", null), scored("c", 1, 3, null)] });
  assert.equal(result.earned, 6);
  assert.equal(result.available, 18);
  assert.equal(currentQualityScore([{ qualityScore: 2 }, { qualityScore: 0 }]), 0);
  assert.equal(currentQualityScore([]), null);
});

test("bands follow the thresholds at each edge", () => {
  assert.deepEqual([100, 85, 84, 65, 64, 40, 39, 0].map(scoreBand), ["EXCELLENT", "EXCELLENT", "ON_TRACK", "ON_TRACK", "NEEDS_SUPPORT", "NEEDS_SUPPORT", "AT_RISK", "AT_RISK"]);
  assert.equal(scoreBand(null), null);
});

test("tasks but no submissions is 0% and At risk", () => {
  assert.deepEqual(studentScore({ tasks: [task("a", "NOTES")], accessStart: start, submissions: [] }), { earned: 0, available: 3, percent: 0, band: "AT_RISK" });
});

test("nothing available gives no percentage (a dash) and no band", () => {
  const none = { earned: 0, available: 0, percent: null, band: null };
  assert.deepEqual(studentScore({ tasks: [], accessStart: start, submissions: [] }), none);
  assert.deepEqual(studentScore({ tasks: [task("draft", "WEEKLY", null, false)], accessStart: start, submissions: [] }), none);
});

test("a late joiner is not charged for tasks released before they joined", () => {
  const tasks = [task("before", "MONTHLY", day(5)), task("sameInstant", "CLASS_TASK", day(12)), task("after", "CLASS_TASK", day(20))];
  const submissions = [scored("sameInstant", 3), scored("after", 2)];
  assert.deepEqual(studentScore({ tasks, submissions, accessStart: day(12) }), { earned: 10, available: 12, percent: 83, band: "ON_TRACK" });
  assert.equal(studentScore({ tasks, submissions, accessStart: day(1) }).available, 27);
  // Only earlier tasks: a dash, not 0.
  assert.equal(studentScore({ tasks, submissions: [], accessStart: day(25) }).percent, null);
  // Unknown start: every released task counts. ISO strings work like Dates.
  assert.equal(studentScore({ tasks, submissions, accessStart: null }).available, 27);
  assert.equal(studentScore({ tasks, submissions, accessStart: day(12).toISOString() }).available, 12);
});

test("catching up on earlier work earns points, capped at 100%", () => {
  const tasks = [task("before", "MONTHLY", day(5)), task("after", "NOTES", day(20))];
  const result = studentScore({ tasks, accessStart: day(12), submissions: [scored("before", 3), scored("after", 3)] });
  assert.deepEqual(result, { earned: 18, available: 3, percent: 100, band: "EXCELLENT" });
});

test("an unknown scoring type falls back to Class task", () => {
  assert.equal(parseScoreType("WEEKLY"), "WEEKLY");
  for (const value of ["weekly", "", null, "toString"]) assert.equal(parseScoreType(value), "CLASS_TASK");
});
