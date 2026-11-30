import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, mock } from "node:test";
import { uploadFileProblem } from "../lib/sirah/direct-upload-policy";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
let allowed = true;
let cohort = "cohort-a";
let row: Record<string, unknown> | null = null;
const fake = {
  lmsResource: {
    findUnique: async () => row,
    findFirst: async () => null,
    create: async ({ data }: { data: Record<string, unknown> }) => { row = { id: "r1", ...data }; return row; },
  },
  sirahCohort: { findUnique: async () => ({ batchCode: "cohort-a" }) },
  lmsSession: { findUnique: async () => ({ id: "session-a", cohortId: "cohort-a" }) },
};
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: fake } });
mock.module(file("../lib/lms/access.ts"), { namedExports: { isAssignedHost: () => false, sirahStudentCohortAccess: async () => ({ allowed, cohortId: cohort }) } });
let content: typeof import("../lib/lms/content");
before(async () => { content = await import("../lib/lms/content"); });

test("resource uploads accept only PDF and PowerPoint up to 50 MB", () => {
  for (const name of ["lesson.pdf", "lesson.ppt", "lesson.PPTX"]) assert.equal(uploadFileProblem("resource", name, 50 * 1024 * 1024), "");
  for (const name of ["lesson.docx", "lesson.png", "lesson.exe"]) assert.match(uploadFileProblem("resource", name, 1), /unsupported/i);
  assert.match(uploadFileProblem("resource", "lesson.pdf", 50 * 1024 * 1024 + 1), /too large/i);
  assert.match(uploadFileProblem("task", "lesson.ppt", 1), /unsupported/i);
});

test("link, file or both create hidden resources; neither is rejected", async () => {
  const scope = { cohortId: "cohort-a" };
  const file = { key: "uploads/file", filename: "slides.pdf", type: "application/pdf", size: 500 };
  await assert.rejects(() => content.createResourceWithAttachment({ scope, title: "Lesson", url: "", file: null, uploadedBy: "staff" }), /link or attach/i);
  const link = await content.createResourceWithAttachment({ scope, title: "Lesson", url: "https://example.com", file: null, uploadedBy: "staff" });
  assert.equal(link.kind, "LINK"); assert.equal(link.visibility, "HIDDEN");
  const only = await content.createResourceWithAttachment({ scope, title: "Lesson", url: "", file, uploadedBy: "staff" });
  assert.equal(only.kind, "FILE"); assert.equal(only.fileSize, BigInt(500));
  const both = await content.createResourceWithAttachment({ scope, title: "Lesson", url: "https://example.com", file, uploadedBy: "staff" });
  assert.equal(both.kind, "LINK"); assert.equal(both.fileKey, file.key);
});

test("file signatures require a signed-in, enrolled student in the published resource cohort", async () => {
  let signatures = 0;
  const sign = async () => { signatures++; return "https://private.example/signed"; };
  row = { id: "r1", cohortId: "cohort-a", sessionId: null, parentRecordingId: null, kind: "LINK", visibility: "PUBLISHED", fileKey: "uploads/file", fileName: "slides.pdf", fileContentType: "application/pdf", contentType: null };
  assert.equal((await content.resolveResourceFile("r1", null, sign)).kind, "login");
  allowed = false; assert.equal((await content.resolveResourceFile("r1", "u1", sign)).kind, "denied");
  allowed = true; cohort = "cohort-b"; assert.equal((await content.resolveResourceFile("r1", "u1", sign)).kind, "missing");
  cohort = "cohort-a"; row.visibility = "HIDDEN"; assert.equal((await content.resolveResourceFile("r1", "u1", sign)).kind, "missing");
  assert.equal(signatures, 0);
  row.visibility = "PUBLISHED"; assert.equal((await content.resolveResourceFile("r1", "u1", sign)).kind, "redirect");
  assert.equal(signatures, 1);
});
