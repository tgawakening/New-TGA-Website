import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };
mock.module("server-only", { namedExports: {} });
mock.module(pathToFileURL(path.resolve(__dirname, "../lib/time/viewer-zone.server.ts")).href, { namedExports: { viewerTimeZone: async () => "UTC" } });
let reads: string[] = [];
const data = { cohort: "A", students: [{ id: "u1", fullName: "A Student", email: "a@example.test", accessStart: new Date("2026-01-01") }, { id: "u2", fullName: "B Student", email: "b@example.test", accessStart: new Date("2026-02-01") }], tasks: [{ id: "t1", title: "Reflection", scoreType: "CLASS_TASK", publishedAt: new Date("2026-01-02"), available: true, classTitle: "Class 01" }, { id: "t2", title: "Notes", scoreType: "NOTES", publishedAt: new Date("2026-01-02"), available: true, classTitle: "Class 02" }, { id: "t3", title: "Old task", scoreType: "CLASS_TASK", publishedAt: null, available: false, classTitle: "Class 01" }], submissions: [{ id: "sub", studentId: "u1", taskId: "t1", answer: "My answer", link: "https://example.test/work", submittedAt: new Date("2026-01-01"), attachments: [{ id: "file", filename: "notes.pdf" }], reviews: [{ id: "r1", reviewerName: "Lead", reviewerRole: "MANAGER", comment: null, qualityScore: 3, scoreNote: "Real insight", reviewedAt: new Date("2026-01-03") }] }, { id: "old", studentId: "u1", taskId: "t3", answer: "Old answer", link: null, submittedAt: new Date("2026-01-01"), attachments: [], reviews: [] }] };
mock.module(pathToFileURL(path.resolve(__dirname, "../lib/lms/student-progress.ts")).href, { namedExports: { cohortProgress: async (cohort: string) => { reads.push(cohort); return data; } } });
const scope = { kind: "teacher" as const, cohorts: ["A"] };
const scope2 = { kind: "admin" as const, cohorts: ["A"] };
let review: { students: string[] | null; self: null } = { students: null, self: null };
const render = async (params: { cohort?: string; student?: string; task?: string; sort?: string }, as: typeof scope | typeof scope2 = scope) => { const { StudentProgress } = await import("../components/sirah/progress/student-progress"); return renderToStaticMarkup(await StudentProgress({ scope: as, review: as === scope2 ? review : undefined, base: "/progress", params })); };
test("matrix and drilldowns render progress and only the selected cohort's submissions", async () => {
  const matrix = await render({ cohort: "A" });
  assert.doesNotMatch(matrix, /Old task/); assert.match(matrix, /50%/); assert.match(matrix, /Not submitted/); assert.match(matrix, /Submitted/);
  const student = await render({ cohort: "A", student: "u1" });
  assert.match(student, /Old answer/); assert.match(student, /No longer available to students/); assert.match(student, /My answer/); assert.match(student, /notes.pdf/); assert.match(student, /example.test\/work/); assert.doesNotMatch(student, /B Student/);
  const task = await render({ cohort: "A", task: "t1" });
  assert.match(task, /A Student/); assert.match(task, /B Student/); assert.match(task, /Not submitted/);
});
test("an unauthorized cohort is rejected before any data read", async () => {
  reads = [];
  assert.match(await render({ cohort: "B", student: "u1" }), /Cohort not found/);
  assert.deepEqual(reads, []);
});
test("the roster shows score, band and band filters; a late joiner with nothing released since gets a dash", async () => {
  const roster = await render({ cohort: "A" });
  // u1: 3 x 2 of 3 x (2 + 1) = 67%. u2 joined after both tasks.
  assert.match(roster, /data-label="Score %"><strong>67%/);
  assert.match(roster, /bandOnTrack">On track/);
  assert.match(roster, /data-label="Score %"><strong>—/);
  assert.match(roster, /Average score<\/span><strong>67%/);
  assert.match(roster, /aria-label="Score bands">.*All students.*At risk.*Needs support.*On track.*Excellent/);
  assert.doesNotMatch(roster, /<span>Fully submitted<\/span>/);
});
test("only staff get the 0-3 control, with its anchors; everyone here sees the saved score", async () => {
  const staff = await render({ cohort: "A", task: "t1" }, scope2);
  for (const text of ["0 Missing", "1 Attempted", "2 Solid", "3 Distinction", "Nothing submitted", "Real insight"]) assert.ok(staff.includes(text), text);
  // A Manager gets it only for students assigned to them.
  review = { students: ["u2"], self: null };
  assert.doesNotMatch(await render({ cohort: "A", student: "u1" }, scope2), /Quality score/);
  review = { students: ["u1"], self: null };
  assert.match(await render({ cohort: "A", student: "u1" }, scope2), /Quality score/);
  const teacher = await render({ cohort: "A", task: "t1" });
  assert.doesNotMatch(teacher, /Quality score/); assert.match(teacher, /Real insight/);
});
