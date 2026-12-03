/** Task resource attachments: parsing on the admin form, and the reviewer's
 * list (each file must pass the existing canViewFile rule). */
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { before, beforeEach, mock } from "node:test";
import { installFakePrisma, table, tables } from "./fixtures/fake-prisma";
installFakePrisma();

const file = (relative: string) => pathToFileURL(path.resolve(__dirname, relative)).href;
let viewable = new Set<string>();
mock.module("server-only", { namedExports: {} });
mock.module(file("../lib/files/access.ts"), { namedExports: { canViewFile: async (id: string) => (viewable.has(id) ? { ok: true } : { ok: false, reason: "missing" }) } });

let lib: typeof import("../lib/classwork/task-resources");
before(async () => {
  lib = await import("../lib/classwork/task-resources");
});
beforeEach(() => {
  tables.clear();
  viewable = new Set(["notes"]);
  const base = { parentRecordingId: null, bunnyVideoId: null, sessionId: "s1", publishedAt: new Date(), sizeBytes: null, fileSize: 1000, fileContentType: "application/pdf", originalFilename: null, storageKey: null, session: null };
  table("lmsResource").push(
    { ...base, id: "notes", title: "Notes", kind: "FILE", url: null, contentType: null, fileKey: "k1", fileName: "notes.pdf" },
    { ...base, id: "other-file", title: "Other class notes", kind: "FILE", url: null, contentType: null, fileKey: "k2", fileName: "x.pdf" },
    { ...base, id: "link", title: "Timeline", kind: "LINK", url: "https://example.org/t", contentType: null, fileKey: null, fileName: null },
    { ...base, id: "rec", title: "Recording", kind: "LINK", url: "https://example.org/v", contentType: "video/x-external-recording", fileKey: null, fileName: null },
  );
  table("lmsTask").push({ id: "t1", resourceIds: ["notes", "other-file", "link", "rec", "../bad"] });
});

const form = (ids: string[]) => {
  const f = new FormData();
  for (const id of ids) f.append("resourceIds", id);
  return f;
};

test("the admin form accepts real resources only, never recordings, and keeps the chosen order", async () => {
  assert.deepEqual(await lib.parseTaskResources(form(["link", "notes"])), ["link", "notes"]);
  assert.deepEqual(await lib.parseTaskResources(form([])), []);
  await assert.rejects(lib.parseTaskResources(form(["rec"])), /no longer exists/);
  await assert.rejects(lib.parseTaskResources(form(["ghost"])), /no longer exists/);
  await assert.rejects(lib.parseTaskResources(form(Array.from({ length: 11 }, (_, i) => `r${i}`))), /up to 10/);
});

test("a reviewer sees only attached files the existing file rule lets them open, plus https links", async () => {
  const list = await lib.reviewerTaskResources("t1");
  assert.deepEqual(list.map((r) => r.id), ["notes", "link"]);
  assert.equal(list[1].href, "https://example.org/t");
  assert.deepEqual(lib.taskResourceIds(["a", 1, "../x", "b"]), ["a", "b"]);
});
