import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, mock, test } from "node:test";
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
let who: { id: string; email: string } | null = null;
let manager = false;
let cohorts: string[] = [];
let enrolled = true;
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: {
  lmsSession: { findFirst: async ({ where }: { where: { id: string; cohortId: string } }) => where.id === "session" && where.cohortId === "A" ? { id: "session" } : null },
  sirahLesson: { findUnique: async ({ where }: { where: { id: string } }) => where.id === "lesson" ? { id: "lesson" } : null },
} } });
mock.module(file("../lib/lms/access.ts"), { namedExports: { sirahStudentCohortAccess: async () => ({ allowed: enrolled, cohortId: enrolled ? "A" : null }) } });
mock.module(file("../lib/lms/student-progress.ts"), { namedExports: { teacherProgressCohorts: async () => cohorts } });
mock.module(file("../lib/lms/task-admin-access.ts"), { namedExports: { taskAdminRole: async () => manager ? "MANAGER" : null } });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => who } });
mock.module(file("../lib/auth/admin-session.ts"), { namedExports: { getCurrentAdmin: async () => null } });
let notes: typeof import("../lib/lms/student-notes");
before(async () => { notes = await import("../lib/lms/student-notes"); });

test("target requires enrollment and a session in the student's cohort", async () => {
  assert.deepEqual(await notes.studentNoteTarget("student", "s_session"), { cohortId: "A", sessionId: "session", lessonId: null });
  assert.equal(await notes.studentNoteTarget("student", "s_other"), null);
  assert.equal(await notes.studentNoteTarget("student", "s_session/other"), null);
  assert.deepEqual(await notes.studentNoteTarget("student", "l_lesson"), { cohortId: "A", lessonId: "lesson", sessionId: null });
  enrolled = false;
  assert.equal(await notes.studentNoteTarget("student", "l_lesson"), null);
  enrolled = true;
});
test("students see their own notes; teachers are scoped and managers see all cohorts", async () => {
  const note = { studentId: "student", cohortId: "A" };
  who = { id: "student", email: "student@example.test" }; assert.equal(await notes.canReadNote(note), true);
  who = { id: "other", email: "other@example.test" }; assert.equal(await notes.canReadNote(note), false);
  cohorts = ["B"]; assert.equal(await notes.canReadNote(note), false);
  cohorts = ["A"]; assert.equal(await notes.canReadNote(note), true);
  cohorts = []; manager = true; assert.equal(await notes.canReadNote(note), true);
  manager = false; who = null; assert.equal(await notes.canReadNote(note), false);
});
