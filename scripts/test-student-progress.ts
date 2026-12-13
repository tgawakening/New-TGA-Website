import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { mock } from "node:test";
import { SIRAH_BATCH } from "../lib/sirah/catalog";
const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
let identity: { id: string; email: string } | null = { id: "teacher", email: "teacher@example.test" };
let admin: "MANAGER" | "SUPER_ADMIN" | null = null;
let studentCohort = "A";
let visibleTask = true;
let signed = 0;
let ownerAccess = false;
let sessionCohorts = ["A"];
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/auth/session.ts"), { namedExports: { getSessionIdentity: async () => identity } });
mock.module(file("../lib/lms/task-admin-access.ts"), { namedExports: { taskAdminRole: async () => admin } });
mock.module(file("../lib/lms/schedule.ts"), { namedExports: { hostsForIdentity: async (user: typeof identity) => user?.email === "teacher@example.test" ? [{ id: "host-a" }] : [] } });
mock.module(file("../lib/lms/access.ts"), { namedExports: { sirahStudentCohortAccess: async () => ({ allowed: true, cohortId: studentCohort }) } });
mock.module(file("../lib/lms/cohort-students.ts"), { namedExports: { cohortStudents: async () => [] } });
mock.module(file("../lib/lms/tasks.ts"), { namedExports: { tasksAvailable: async () => true, visibleWhere: (cohort: string) => ({ cohort }), studentTaskDetail: async () => ownerAccess ? { id: "task-a" } : null } });
mock.module(file("../lib/sirah/direct-upload.ts"), { namedExports: { presignPrivateAttachment: async () => { signed++; return "https://example.test/file"; } } });
mock.module(file("../lib/sirah/http.ts"), { namedExports: { sirahResponseError: () => new Response(null, { status: 404 }) } });
mock.module(file("../services/sirah-registration.service.ts"), { namedExports: { SirahError: class extends Error {} } });
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: {
  lmsSession: { findMany: async () => sessionCohorts.map((cohortId) => ({ cohortId })) },
  sirahCohort: { findMany: async () => [{ batchCode: "B" }, { batchCode: "A" }, { batchCode: SIRAH_BATCH }] },
  sirahOrder: { findMany: async () => [] },
  lmsTask: { findFirst: async ({ where }: { where: { OR: { session?: { is: { cohortId: string } } }[]; id: string } }) => visibleTask && where.OR[0]?.session?.is.cohortId === "A" && where.id === "task-a" ? { id: "task-a" } : null },
  lmsTaskAttachment: { findUnique: async () => ({ storageKey: "private", filename: "answer.pdf", contentType: "application/pdf", submission: { taskId: "task-a", studentId: "student" } }) },
} } });

test("admins see all cohorts, teachers only host-assigned cohorts, and other users are denied", async () => {
  const { progressScope } = await import("../lib/lms/student-progress");
  admin = "MANAGER";
  const scope = await progressScope("admin");
  assert.ok(scope?.cohorts.includes("A") && scope.cohorts.includes("B"));
  admin = null;
  assert.equal(await progressScope("admin"), null);
  assert.deepEqual((await progressScope("teacher"))?.cohorts, ["A"]);
  identity = { id: "other", email: "other@example.test" };
  assert.equal(await progressScope("teacher"), null);
  identity = { id: "teacher", email: "teacher@example.test" };
});

test("a teacher with an active host and no sessions gets the configured cohorts", async () => {
  const { progressScope, teacherMayReadSubmission, teacherProgressCohorts } = await import("../lib/lms/student-progress");
  const configured = ["A", "B", SIRAH_BATCH].sort();
  sessionCohorts = [];
  try {
    assert.deepEqual(await teacherProgressCohorts(identity), configured);
    assert.deepEqual((await progressScope("teacher"))?.cohorts, configured);
    assert.equal(await teacherMayReadSubmission(identity, "student", "task-a"), true);
    // No active host: still nothing, with or without sessions.
    identity = { id: "other", email: "other@example.test" };
    assert.deepEqual(await teacherProgressCohorts(identity), []);
    assert.equal(await progressScope("teacher"), null);
    assert.equal(await teacherMayReadSubmission(identity, "student", "task-a"), false);
    assert.deepEqual(await teacherProgressCohorts(null), []);
  } finally {
    sessionCohorts = ["A"];
    identity = { id: "teacher", email: "teacher@example.test" };
  }
  // Session-derived cohorts stay primary: no fallback once there is one.
  assert.deepEqual(await teacherProgressCohorts(identity), ["A"]);
});

test("attachment access checks cohort and task cohort for teachers", async () => {
  const { GET } = await import("../app/api/sirah/tasks/attachments/[id]/route");
  const request = new Request("https://example.test/api/sirah/tasks/attachments/file");
  const params = { params: Promise.resolve({ id: "file" }) };
  signed = 0; studentCohort = "B"; visibleTask = true;
  assert.equal((await GET(request, params)).status, 404);
  assert.equal(signed, 0);
  studentCohort = "A"; visibleTask = false;
  assert.equal((await GET(request, params)).status, 404);
  assert.equal(signed, 0);
  visibleTask = true;
  assert.equal((await GET(request, params)).status, 303);
  assert.equal(signed, 1);
  identity = { id: "other", email: "other@example.test" };
  assert.equal((await GET(request, params)).status, 404);
  assert.equal(signed, 1);
});


test("existing owner and manager attachment access remains intact", async () => {
  const { GET } = await import("../app/api/sirah/tasks/attachments/[id]/route");
  const request = new Request("https://example.test/api/sirah/tasks/attachments/file");
  const params = { params: Promise.resolve({ id: "file" }) };
  identity = { id: "student", email: "student@example.test" }; admin = null; ownerAccess = true;
  assert.equal((await GET(request, params)).status, 303);
  ownerAccess = false; assert.equal((await GET(request, params)).status, 404);
  admin = "MANAGER"; assert.equal((await GET(request, params)).status, 303);
});
