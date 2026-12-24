/** canViewSubmission / canReviewSubmission: the real policy module, with only
 * the existing rules it composes replaced by controllable doubles. */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
let adminRole: "SUPER_ADMIN" | "MANAGER" | null = null;
let identity: { id: string; email: string; fullName: string } | null = null;
let teacherCohorts: string[] = [];
/** teacherMayReadSubmission double: student -> the cohort they are enrolled in. */
const enrolled: Record<string, string> = { amina: "batch", bilal: "batch", other: "other-batch" };
/** studentTaskDetail double: the tasks each student can currently see. */
const visibleTasks: Record<string, string[]> = { amina: ["session-task", "standalone-task"], bilal: ["session-task"] };

mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/lms/task-admin-access.ts"), { namedExports: { taskAdminRole: async () => adminRole } });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/lms/student-progress.ts"), {
  namedExports: {
    teacherProgressCohorts: async () => teacherCohorts,
    teacherMayReadSubmission: async (_who: unknown, studentId: string) => teacherCohorts.includes(enrolled[studentId]),
  },
});
mock.module(file("../lib/lms/tasks.ts"), { namedExports: { studentTaskDetail: async (userId: string, taskId: string) => (visibleTasks[userId]?.includes(taskId) ? { id: taskId } : null) } });

let policy: typeof import("../lib/classwork/policy");
before(async () => {
  policy = await import("../lib/classwork/policy");
});
beforeEach(() => {
  tables.clear();
  adminRole = null;
  identity = null;
  teacherCohorts = [];
  table("zoomHost").push({ id: "host-k", email: "kareem@example.test", active: true }, { id: "host-s", email: "sara@example.test", active: true });
  table("lmsSession").push({ id: "s1", cohortId: "batch", zoomHostId: "host-k" });
  table("lmsTask").push({ id: "session-task", sessionId: "s1", recordingId: null, recording: null }, { id: "standalone-task", sessionId: null, recordingId: null, recording: null });
  table("lmsTaskSubmission").push(
    { id: "sub-amina", taskId: "session-task", studentId: "amina" },
    { id: "sub-bilal", taskId: "session-task", studentId: "bilal" },
    { id: "sub-other", taskId: "session-task", studentId: "other" },
    { id: "sub-standalone", taskId: "standalone-task", studentId: "amina" },
  );
});

// The fake resolves lmsSession.zoomHost through zoomHostId.
const asTeacher = async (email: string, cohorts: string[]) => {
  identity = { id: `user-${email}`, email, fullName: email };
  teacherCohorts = cohorts;
  return policy.currentReviewer();
};
const ref = (id: string) => policy.loadSubmissionRef(id);

test("a Manager may review and view only the students assigned to them", async () => {
  adminRole = "MANAGER";
  identity = { id: "mgr", email: "m@example.test", fullName: "Manager" };
  assert.equal(await policy.canReviewSubmission(await policy.currentReviewer(), await ref("sub-amina")), false, "nobody assigned yet");
  table("reviewerAssignment").push({ id: "a", studentUserId: "amina", managerUserId: "mgr" }, { id: "b", studentUserId: "bilal", managerUserId: "someone-else" });
  const reviewer = await policy.currentReviewer();
  for (const [id, allowed] of [["sub-amina", true], ["sub-bilal", false], ["sub-other", false]] as const) {
    assert.equal(await policy.canReviewSubmission(reviewer, await ref(id)), allowed);
    assert.equal(await policy.canViewSubmission(reviewer, await ref(id)), allowed);
  }
});

test("staff who are also students never review their own work, and open it as a student", async () => {
  adminRole = "MANAGER";
  identity = { id: "amina", email: "amina@example.test", fullName: "Amina" };
  // As a Review Lead: any student but themselves, even if a row says otherwise.
  table("roleGrant").push({ id: "g", userId: "amina", role: "REVIEW_LEAD", revokedAt: null });
  table("reviewerAssignment").push({ id: "a", studentUserId: "amina", managerUserId: "amina" });
  const viewer = await policy.currentViewer();
  assert.equal(await policy.canReviewSubmission(viewer, await ref("sub-bilal")), true);
  assert.equal(await policy.canReviewSubmission(viewer, await ref("sub-amina")), false);
  assert.equal(policy.viewerOf(viewer, await ref("sub-bilal")), viewer);
  const own = policy.viewerOf(viewer, await ref("sub-amina"));
  assert.equal(own?.kind, "student");
  assert.equal(await policy.canViewSubmission(own, await ref("sub-amina")), true);
});

test("a Review Lead and the Super Admin may review and view any submission", async () => {
  adminRole = "SUPER_ADMIN";
  assert.equal(await policy.canReviewSubmission(await policy.currentReviewer(), await ref("sub-amina")), true);
  adminRole = "MANAGER";
  identity = { id: "mgr", email: "m@example.test", fullName: "Manager" };
  table("roleGrant").push({ id: "g", userId: "mgr", role: "REVIEW_LEAD", revokedAt: null });
  const reviewer = await policy.currentReviewer();
  assert.equal(reviewer?.kind, "staff");
  for (const id of ["sub-amina", "sub-other", "sub-standalone"]) {
    assert.equal(await policy.canReviewSubmission(reviewer, await ref(id)), true);
    assert.equal(await policy.canViewSubmission(reviewer, await ref(id)), true);
  }
});

test("the class's teacher (the session host) may review students of their cohort only", async () => {
  const kareem = await asTeacher("kareem@example.test", ["batch"]);
  assert.equal(kareem?.kind, "teacher");
  assert.equal(await policy.canReviewSubmission(kareem, await ref("sub-amina")), true);
  assert.equal(await policy.canReviewSubmission(kareem, await ref("sub-bilal")), true);
  assert.equal(await policy.canReviewSubmission(kareem, await ref("sub-other")), false, "a student outside the teacher's cohort");
  assert.equal(await policy.canReviewTask(kareem, "session-task"), true);
});

test("another teacher of the same cohort is not this class's teacher", async () => {
  const sara = await asTeacher("sara@example.test", ["batch"]);
  assert.equal(await policy.canReviewSubmission(sara, await ref("sub-amina")), false);
  assert.equal(await policy.canReviewTask(sara, "session-task"), false);
  // A standalone recording task has no single class: the cohort rule applies.
  assert.equal(await policy.canReviewSubmission(sara, await ref("sub-standalone")), true);
});

test("a signed-in account that teaches nothing is not a reviewer", async () => {
  identity = { id: "amina", email: "amina@example.test", fullName: "Amina" };
  assert.equal(await policy.currentReviewer(), null);
  assert.equal(await policy.canReviewSubmission(null, await ref("sub-amina")), false);
});

test("a student sees only their own submission, and only while the task is visible to them", async () => {
  identity = { id: "amina", email: "amina@example.test", fullName: "Amina" };
  const amina = await policy.currentViewer();
  assert.equal(amina?.kind, "student");
  assert.equal(await policy.canViewSubmission(amina, await ref("sub-amina")), true);
  assert.equal(await policy.canViewSubmission(amina, await ref("sub-bilal")), false, "never another student's work");
  visibleTasks.amina = [];
  assert.equal(await policy.canViewSubmission(amina, await ref("sub-amina")), false, "enrolment / publication lapsed");
  visibleTasks.amina = ["session-task", "standalone-task"];
  assert.equal(await policy.canReviewSubmission(amina, await ref("sub-amina")), false, "students never review");
});

test("malformed or unknown ids are refused", async () => {
  adminRole = "SUPER_ADMIN";
  const reviewer = await policy.currentReviewer();
  assert.equal(await policy.loadSubmissionRef("../x"), null);
  assert.equal(await policy.canReviewSubmission(reviewer, await ref("missing")), false);
  assert.equal(await policy.canReviewTask(reviewer, "bad id"), false);
});
