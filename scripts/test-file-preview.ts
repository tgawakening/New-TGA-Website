/** File preview pipeline. No network, storage or database: Prisma is the
 * in-memory fake, buckets are in-memory stores, and Gotenberg is a local HTTP
 * double that returns a real PDF. PDF.js and sharp run for real. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before, beforeEach } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { installFakePrisma, table, tables, type Row } from "./fixtures/fake-prisma";
installFakePrisma();

type Pipeline = typeof import("../lib/files/preview-pipeline");
type Payload = typeof import("../lib/files/preview-payload");
type Storage = typeof import("../lib/files/storage");
type Kind = typeof import("../lib/files/file-kind");
type Thumb = typeof import("../lib/files/thumbnail");
let pipeline: Pipeline, payload: Payload, storage: Storage, kind: Kind, thumb: Thumb;

const buckets = new Map<string, Map<string, { body: Uint8Array; type: string }>>();
const bucket = (name: string) => buckets.get(name) ?? buckets.set(name, new Map()).get(name)!;

let samplePdf: Uint8Array;
let gotenberg: Server;
let gotenbergMode: "ok" | "fail" = "ok";
const gotenbergCalls: { filename: string; bytes: number }[] = [];

async function makePdf(pages: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([960, 540]).drawText(`Slide ${i}`, { x: 60, y: 440, size: 48, font });
  return doc.save();
}

before(async () => {
  samplePdf = await makePdf(3);
  gotenberg = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("latin1");
      gotenbergCalls.push({ filename: /filename="([^"]+)"/.exec(body)?.[1] ?? "", bytes: chunks.reduce((n, c) => n + c.length, 0) });
      if (req.url !== "/forms/libreoffice/convert" || gotenbergMode === "fail") {
        res.writeHead(500).end("conversion error");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/pdf" }).end(Buffer.from(samplePdf));
    });
  });
  await new Promise<void>((resolve) => gotenberg.listen(0, "127.0.0.1", resolve));
  process.env.GOTENBERG_URL = `http://127.0.0.1:${(gotenberg.address() as AddressInfo).port}`;

  storage = await import("../lib/files/storage");
  storage.fileStorageRuntime.open = (name) => ({
    async get(key) {
      const object = bucket(name).get(key);
      if (!object) throw Object.assign(new Error("NoSuchKey"), { $metadata: { httpStatusCode: 404 } });
      return object.body;
    },
    async put(key, body, type) {
      bucket(name).set(key, { body, type });
    },
    async delete(key) {
      bucket(name).delete(key);
    },
    async sign({ key, contentType, inline, expiresIn }) {
      return `https://signed.example.test/${name}/${encodeURIComponent(key)}?type=${encodeURIComponent(contentType ?? "")}&disposition=${inline ? "inline" : "attachment"}&expires=${expiresIn}`;
    },
  });
  pipeline = await import("../lib/files/preview-pipeline");
  payload = await import("../lib/files/preview-payload");
  kind = await import("../lib/files/file-kind");
  thumb = await import("../lib/files/thumbnail");
});
after(() => gotenberg.close());
beforeEach(() => {
  tables.clear();
  buckets.clear();
  gotenbergCalls.length = 0;
  gotenbergMode = "ok";
  process.env.GOTENBERG_URL = process.env.GOTENBERG_URL || "";
});

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

function resource(overrides: Row): Row {
  const row: Row = {
    id: `res-${Math.random().toString(36).slice(2, 10)}`, kind: "FILE", title: "Week 6 slides", storageKey: null, contentType: null, originalFilename: null, sizeBytes: null,
    fileKey: null, fileName: null, fileContentType: null, fileSize: null, previewKey: null, previewStatus: null, thumbnailKey: null, pageCount: null,
    previewError: null, previewUpdatedAt: null, downloadsAllowed: true, visibility: "PUBLISHED", sessionId: null, cohortId: "cohort", parentRecordingId: null,
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
  table("lmsResource").push(row);
  return row;
}

test("file kinds: PDF, Office, image, media and unsupported", () => {
  assert.equal(kind.fileKind("application/pdf", "a.pdf"), "pdf");
  assert.equal(kind.fileKind(PPTX, "a.pptx"), "office");
  assert.equal(kind.fileKind("application/octet-stream", "notes.docx"), "office");
  assert.equal(kind.fileKind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx"), "office");
  assert.equal(kind.fileKind("image/png", "a.png"), "image");
  assert.equal(kind.fileKind("image/heic", "a.heic"), "other");
  assert.equal(kind.fileKind("video/mp4", "a.mp4"), "video");
  assert.equal(kind.fileKind("video/x-external-recording", null), "other");
  assert.equal(kind.fileKind("audio/mpeg", "a.mp3"), "audio");
  assert.equal(kind.fileKind("application/epub+zip", "a.epub"), "other");
  assert.equal(kind.isDeck(PPTX, "a.pptx"), true);
  assert.equal(kind.pdfName("Lecture 3.pptx"), "Lecture 3.pdf");
});

test("PDF.js renders a real first-page thumbnail and counts pages", async () => {
  const { pageCount, png } = await thumb.pdfThumbnail(samplePdf);
  assert.equal(pageCount, 3);
  assert.ok(png);
  const meta = await sharp(Buffer.from(png)).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 480);
});

test("a PDF needs no conversion: READY, preview points at the original, thumbnail stored", async () => {
  const row = resource({ storageKey: "sirah/classroom/u/notes.pdf", contentType: "application/pdf", originalFilename: "notes.pdf", sizeBytes: BigInt(samplePdf.length) });
  bucket("stored").set(row.storageKey as string, { body: samplePdf, type: "application/pdf" });
  await pipeline.enqueuePreview(row.id as string);
  assert.equal(row.previewStatus, "PENDING");
  // enqueue runs detached outside a request; process explicitly for determinism.
  const result = await pipeline.processPreview(row.id as string, new Date(Date.now() + 1));
  assert.ok(result === "ready" || result === "skipped");
  await waitFor(() => row.previewStatus === "READY");
  assert.equal(row.previewKey, null);
  assert.equal(row.pageCount, 3);
  assert.equal(row.thumbnailKey, `thumbnails/${row.id}.png`);
  assert.equal(bucket("stored").get(`thumbnails/${row.id}.png`)?.type, "image/png");
  assert.equal(gotenbergCalls.length, 0);
});

test("a PPTX is converted by Gotenberg into the same bucket, under a neutral filename", async () => {
  const row = resource({ kind: "LINK", fileKey: "uploads/abc/Private Lecture.pptx", fileName: "Private Lecture.pptx", fileContentType: PPTX, fileSize: BigInt(1234) });
  bucket("attachment").set(row.fileKey as string, { body: new Uint8Array(1234), type: PPTX });
  await pipeline.markPreviewPending(row.id as string);
  assert.equal(await pipeline.processPreview(row.id as string), "ready");
  assert.equal(row.previewStatus, "READY");
  assert.equal(row.previewKey, `derived/${row.id}.pdf`);
  assert.equal(bucket("attachment").get(`derived/${row.id}.pdf`)?.type, "application/pdf");
  assert.ok(bucket("attachment").has(`thumbnails/${row.id}.png`));
  assert.equal(bucket("stored").size, 0, "derived objects stay in the source file's bucket");
  assert.equal(row.pageCount, 3);
  assert.deepEqual(gotenbergCalls.map((c) => c.filename), ["document.pptx"], "the original filename never leaves the app");
});

test("a converter failure marks FAILED; staff retry re-queues and succeeds; reruns are idempotent", async () => {
  const row = resource({ kind: "LINK", fileKey: "uploads/abc/deck.pptx", fileName: "deck.pptx", fileContentType: PPTX, fileSize: BigInt(10) });
  bucket("attachment").set(row.fileKey as string, { body: new Uint8Array(10), type: PPTX });
  gotenbergMode = "fail";
  await pipeline.markPreviewPending(row.id as string);
  assert.equal(await pipeline.processPreview(row.id as string), "failed");
  assert.equal(row.previewStatus, "FAILED");
  assert.equal(row.previewError, "converter-failed");

  gotenbergMode = "ok";
  assert.equal(await pipeline.retryPreview(row.id as string), true);
  assert.equal(row.previewStatus, "PENDING");
  assert.equal(row.previewError, null);
  await waitFor(() => row.previewStatus === "READY");
  const firstKey = row.previewKey;
  // Not PENDING any more: a second run does nothing.
  assert.equal(await pipeline.processPreview(row.id as string), "skipped");
  assert.equal(row.previewKey, firstKey);
  assert.equal([...bucket("attachment").keys()].filter((k) => k.startsWith("derived/")).length, 1, "a retry overwrites, never duplicates");
});

test("the lease stops two runs converting the same file; a stale lease is recovered by the sweep", async () => {
  const row = resource({ kind: "LINK", fileKey: "uploads/abc/deck.pptx", fileName: "deck.pptx", fileContentType: PPTX, fileSize: BigInt(10) });
  bucket("attachment").set(row.fileKey as string, { body: new Uint8Array(10), type: PPTX });
  await pipeline.markPreviewPending(row.id as string);
  const now = new Date();
  const [a, b] = await Promise.all([pipeline.processPreview(row.id as string, now), pipeline.processPreview(row.id as string, new Date(now.getTime() + 5))]);
  assert.deepEqual([a, b].sort(), ["ready", "skipped"]);
  assert.equal(gotenbergCalls.length, 1);

  // A run that crashed mid-way leaves PENDING with an old lease.
  const stuck = resource({ storageKey: "sirah/classroom/u/x.pdf", contentType: "application/pdf", originalFilename: "x.pdf", previewStatus: "PENDING", previewUpdatedAt: new Date(Date.now() - 11 * 60 * 1000) });
  bucket("stored").set(stuck.storageKey as string, { body: samplePdf, type: "application/pdf" });
  // A file from before this feature (never processed) is backfilled.
  const old = resource({ storageKey: "sirah/classroom/u/y.png", contentType: "image/png", originalFilename: "y.png" });
  bucket("stored").set(old.storageKey as string, { body: new Uint8Array(await sharp({ create: { width: 900, height: 600, channels: 3, background: "#2b6" } }).png().toBuffer()), type: "image/png" });
  // A link with no file is never touched.
  const link = resource({ kind: "LINK", url: "https://example.test" });
  const result = await pipeline.sweepPreviews({ limit: 10 });
  assert.equal(result.queued, 1);
  assert.equal(stuck.previewStatus, "READY");
  assert.equal(old.previewStatus, "READY");
  assert.equal(old.thumbnailKey, `thumbnails/${old.id}.png`);
  assert.equal(link.previewStatus, null);
});

test("no converter configured, unsupported types and oversize files fail safely", async () => {
  const saved = process.env.GOTENBERG_URL;
  process.env.GOTENBERG_URL = "";
  const deck = resource({ kind: "LINK", fileKey: "uploads/a/d.pptx", fileName: "d.pptx", fileContentType: PPTX, fileSize: BigInt(10) });
  const epub = resource({ storageKey: "sirah/classroom/u/b.epub", contentType: "application/epub+zip", originalFilename: "b.epub" });
  const huge = resource({ storageKey: "sirah/classroom/u/h.pdf", contentType: "application/pdf", originalFilename: "h.pdf", sizeBytes: BigInt(60 * 1024 * 1024) });
  for (const r of [deck, epub, huge]) {
    await pipeline.markPreviewPending(r.id as string);
    assert.equal(await pipeline.processPreview(r.id as string), "failed");
  }
  process.env.GOTENBERG_URL = saved;
  assert.equal(deck.previewError, "converter-not-configured");
  assert.equal(epub.previewError, "unsupported-type");
  assert.equal(huge.previewError, "too-large");
});

test("preview payload: inline converted PDF, download only when allowed, PENDING and FAILED states", async () => {
  const row = resource({ kind: "LINK", fileKey: "uploads/abc/deck.pptx", fileName: "deck.pptx", fileContentType: PPTX, fileSize: BigInt(10), previewStatus: "READY", previewKey: "derived/x.pdf", pageCount: 12, downloadsAllowed: false });
  const asStudent = await payload.previewPayload(row as never, "student");
  assert.equal(asStudent.kind, "pdf");
  assert.equal(asStudent.deck, true);
  assert.equal(asStudent.pageCount, 12);
  assert.match(asStudent.url!, /attachment\/derived%2Fx\.pdf\?type=application%2Fpdf&disposition=inline&expires=600/);
  assert.equal(asStudent.downloadUrl, null, "downloads switched off: no download link for students");
  assert.equal(asStudent.canRetry, false);
  const asStaff = await payload.previewPayload(row as never, "staff");
  assert.match(asStaff.downloadUrl!, /disposition=attachment/);
  assert.ok(!JSON.stringify(asStudent).includes('"previewKey"') && !JSON.stringify(asStudent).includes('"fileKey"'));

  row.previewStatus = "PENDING";
  const pending = await payload.previewPayload(row as never, "student");
  assert.equal(pending.status, "PENDING");
  assert.equal(pending.url, null);

  row.previewStatus = "FAILED";
  row.previewError = "converter-timeout";
  row.downloadsAllowed = true;
  const failed = await payload.previewPayload(row as never, "student");
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.message, "Converting the document took too long.");
  assert.match(failed.downloadUrl!, /disposition=attachment/, "FAILED falls back to download");
  assert.equal((await payload.previewPayload(row as never, "host")).canRetry, true);
});

test("an Office file from before this feature is queued on first view; a PDF shows at once", async () => {
  const deck = resource({ kind: "LINK", fileKey: "uploads/abc/deck.pptx", fileName: "deck.pptx", fileContentType: PPTX, fileSize: BigInt(10) });
  bucket("attachment").set(deck.fileKey as string, { body: new Uint8Array(10), type: PPTX });
  const first = await payload.previewPayload(deck as never, "student");
  assert.equal(first.status, "PENDING");
  await waitFor(() => deck.previewStatus === "READY");
  const pdf = resource({ storageKey: "sirah/classroom/u/n.pdf", contentType: "application/pdf", originalFilename: "n.pdf" });
  const shown = await payload.previewPayload(pdf as never, "student");
  assert.equal(shown.status, "READY");
  assert.match(shown.url!, /stored\/sirah%2Fclassroom%2Fu%2Fn\.pdf\?type=application%2Fpdf&disposition=inline/);
});

test("deleting a resource removes its derived objects from the right bucket", async () => {
  bucket("attachment").set("derived/r1.pdf", { body: new Uint8Array(1), type: "application/pdf" });
  bucket("attachment").set("thumbnails/r1.png", { body: new Uint8Array(1), type: "image/png" });
  bucket("attachment").set("uploads/keep.pptx", { body: new Uint8Array(1), type: PPTX });
  await pipeline.removePreviewObjects("r1", pipeline.removedBucket({ storageKey: null, fileKey: "uploads/x" }));
  assert.deepEqual([...bucket("attachment").keys()], ["uploads/keep.pptx"]);
});

async function waitFor(check: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("Timed out waiting for the background run.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("canViewFile refuses before anything is signed: no session, or a malformed id", async () => {
  const access = await import("../lib/files/access");
  const row = resource({ storageKey: "sirah/classroom/u/n.pdf", contentType: "application/pdf", originalFilename: "n.pdf" });
  const signedOut = await access.canViewFile(row.id as string, new Request("https://app.example.test/api/files/x/preview-url"));
  assert.deepEqual(signedOut, { ok: false, reason: "login" });
  const malformed = await access.canViewFile("../../etc", new Request("https://app.example.test/"));
  assert.deepEqual(malformed, { ok: false, reason: "missing" });
});
