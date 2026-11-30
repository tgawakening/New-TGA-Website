import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, mock } from "node:test";

const file = (p: string) => pathToFileURL(path.resolve(__dirname, p)).href;
let gate = { allowed: true, cohortId: "cohort-a" };
const date = (day: number) => new Date(`2026-11-${String(day).padStart(2, "0")}T12:00:00Z`);
const sessions = [{ id: "sa", title: "Class A", cohortId: "cohort-a" }, { id: "sb", title: "Class B", cohortId: "cohort-b" }];
const rows = [
  { id: "parent-global", title: "Recording", cohortId: null, sessionId: null, parentRecordingId: null, kind: "LINK", contentType: "video/x-external-recording", visibility: "PUBLISHED", url: "https://example.test", createdAt: date(1) },
  { id: "parent-b", title: "Other recording", cohortId: "cohort-b", sessionId: null, parentRecordingId: null, kind: "LINK", contentType: "video/x-external-recording", visibility: "PUBLISHED", url: "https://example.test", createdAt: date(1) },
  { id: "parent-hidden", title: "Hidden recording", cohortId: "cohort-a", sessionId: null, parentRecordingId: null, kind: "LINK", contentType: "video/x-external-recording", visibility: "HIDDEN", url: "https://example.test", createdAt: date(1) },
  { id: "whole", title: "Whole", cohortId: "cohort-a", sessionId: null, parentRecordingId: null, kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/whole", fileName: "whole.pdf", createdAt: date(2) },
  { id: "session", title: "Session", cohortId: null, sessionId: "sa", parentRecordingId: null, kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/session", fileName: "session.pdf", createdAt: date(3) },
  { id: "recording", title: "Slides", cohortId: "cohort-a", sessionId: null, parentRecordingId: "parent-global", kind: "LINK", url: "https://example.test/slides", visibility: "PUBLISHED", fileKey: "uploads/slides", fileName: "slides.pdf", createdAt: date(4) },
  { id: "other", title: "Other", cohortId: "cohort-b", sessionId: null, parentRecordingId: "parent-global", kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/other", createdAt: date(5) },
  { id: "unassigned", title: "Unassigned", cohortId: null, sessionId: null, parentRecordingId: "parent-global", kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/unassigned", createdAt: date(6) },
  { id: "mismatched", title: "Wrong parent", cohortId: "cohort-a", sessionId: null, parentRecordingId: "parent-b", kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/mismatch", createdAt: date(7) },
  { id: "hidden-parent-child", title: "Hidden parent child", cohortId: "cohort-a", sessionId: null, parentRecordingId: "parent-hidden", kind: "FILE", visibility: "PUBLISHED", fileKey: "uploads/hidden-parent", createdAt: date(8) },
  { id: "hidden", title: "Hidden", cohortId: "cohort-a", sessionId: null, parentRecordingId: null, kind: "FILE", visibility: "HIDDEN", fileKey: "uploads/hidden", createdAt: date(9) },
];
type R = typeof rows[number];
function matches(r: R, w: Record<string, unknown>): boolean {
  return Object.entries(w).every(([key, value]) => {
    if (key === "OR") return (value as Record<string, unknown>[]).some((term) => matches(r, term));
    if (value && typeof value === "object" && "in" in value) return (value as { in: unknown[] }).in.includes((r as Record<string, unknown>)[key]);
    return ((r as Record<string, unknown>)[key] ?? null) === value;
  });
}
const fake = {
  lmsSession: { findMany: async ({ where }: { where: { cohortId: string } }) => sessions.filter((s) => s.cohortId === where.cohortId), findUnique: async ({ where }: { where: { id: string } }) => sessions.find((s) => s.id === where.id) ?? null },
  lmsResource: { findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)), findUnique: async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null, findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null, updateMany: async ({ where, data }: { where: Record<string, unknown>; data: { cohortId: string } }) => { const row = rows.find((r) => matches(r, where)); if (!row) return { count: 0 }; row.cohortId = data.cohortId; return { count: 1 }; } },
  sirahCohort: { findUnique: async ({ where }: { where: { batchCode: string } }) => ["cohort-a", "cohort-b"].includes(where.batchCode) ? { batchCode: where.batchCode } : null },
  lmsAnnouncement: { findMany: async () => [] },
};
mock.module(file("../lib/prisma.ts"), { namedExports: { prisma: fake } });
mock.module(file("../lib/lms/access.ts"), { namedExports: { isAssignedHost: () => false, sirahStudentCohortAccess: async () => gate } });
let content: typeof import("../lib/lms/content");
before(async () => { content = await import("../lib/lms/content"); });

test("student list includes the cohort, session and scoped recording resources newest first", async () => {
  gate = { allowed: true, cohortId: "cohort-a" };
  const result = await content.studentContent("u");
  assert.deepEqual(result.resources.map((r) => r.id), ["recording", "session", "whole"]);
  const slides = result.resources[0];
  assert.equal(slides.href, "https://example.test/slides");
  assert.equal(slides.fileHref, "/api/sirah/lms/resources/recording");
});

test("download checks enrolment, publication and recording cohort before signing", async () => {
  let signed = 0; const sign = async () => { signed++; return "https://signed.test"; };
  gate = { allowed: true, cohortId: "cohort-a" };
  for (const id of ["other", "unassigned", "mismatched", "hidden-parent-child", "hidden"]) assert.equal((await content.resolveResourceFile(id, "u", sign)).kind, "missing", id);
  assert.equal(signed, 0);
  for (const id of ["whole", "session", "recording"]) assert.equal((await content.resolveResourceFile(id, "u", sign)).kind, "redirect", id);
  assert.equal(signed, 3);
  gate = { allowed: false, cohortId: "cohort-a" };
  assert.equal((await content.studentContent("u")).resources.length, 0);
  assert.equal((await content.resolveResourceFile("recording", "u", sign)).kind, "denied");
  assert.equal(signed, 3);
});

test("a manager can assign an unscoped older recording resource without changing its publication or file", async () => {
  gate = { allowed: true, cohortId: "cohort-a" };
  const row = rows.find((r) => r.id === "unassigned")!;
  const before = { visibility: row.visibility, fileKey: row.fileKey };
  await content.assignRecordingResourceCohort(row.id, "cohort-a");
  assert.deepEqual({ visibility: row.visibility, fileKey: row.fileKey }, before);
  assert.equal(row.cohortId, "cohort-a");
  assert.ok((await content.studentContent("u")).resources.some((r) => r.id === row.id));
  await assert.rejects(() => content.assignRecordingResourceCohort(row.id, "cohort-b"), /no longer unassigned/);
});
