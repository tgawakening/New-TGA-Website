import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };
let reads: string[] = [];
const data = { cohort: "A", students: [{ id: "u1", fullName: "A Student", email: "a@example.test" }, { id: "u2", fullName: "B Student", email: "b@example.test" }], tasks: [{ id: "t1", title: "Reflection", available: true, classTitle: "Class 01" }, { id: "t2", title: "Notes", available: true, classTitle: "Class 02" }, { id: "t3", title: "Old task", available: false, classTitle: "Class 01" }], submissions: [{ id: "sub", studentId: "u1", taskId: "t1", answer: "My answer", link: "https://example.test/work", submittedAt: new Date("2026-01-01"), attachments: [{ id: "file", filename: "notes.pdf" }] }, { id: "old", studentId: "u1", taskId: "t3", answer: "Old answer", link: null, submittedAt: new Date("2026-01-01"), attachments: [] }] };
mock.module(pathToFileURL(path.resolve(__dirname, "../lib/lms/student-progress.ts")).href, { namedExports: { cohortProgress: async (cohort: string) => { reads.push(cohort); return data; } } });
const scope = { kind: "teacher" as const, cohorts: ["A"] };
const render = async (params: { cohort?: string; student?: string; task?: string; sort?: string }) => { const { StudentProgress } = await import("../components/sirah/progress/student-progress"); return renderToStaticMarkup(await StudentProgress({ scope, base: "/progress", params })); };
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
