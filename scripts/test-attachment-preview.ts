/**
 * Which task-submission attachments may be served inline (the Student progress
 * viewer). Raster images and PDFs only; SVG, HTML and everything else always
 * download.
 *   node --import tsx --test scripts/test-attachment-preview.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { attachmentInlineKind, attachmentSizeLabel, attachmentTypeLabel, attachmentUrl } from "../lib/lms/attachment-preview";

test("only raster images and PDFs are previewable inline", () => {
  for (const type of ["image/png", "image/jpeg", "IMAGE/WEBP", "image/gif; charset=binary"]) assert.equal(attachmentInlineKind(type), "image", type);
  assert.equal(attachmentInlineKind("application/pdf"), "pdf");
  for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/msword", "application/octet-stream", "", null, undefined])
    assert.equal(attachmentInlineKind(type), null, String(type));
});

test("viewer URLs: download by default, inline only on request", () => {
  assert.equal(attachmentUrl("abc"), "/api/sirah/tasks/attachments/abc");
  assert.equal(attachmentUrl("abc", true), "/api/sirah/tasks/attachments/abc?disposition=inline");
  assert.equal(attachmentUrl("a/b"), "/api/sirah/tasks/attachments/a%2Fb");
});

test("tile labels: type and size", () => {
  assert.equal(attachmentTypeLabel("application/pdf", "x.pdf"), "PDF");
  assert.equal(attachmentTypeLabel("image/png", "x.png"), "PNG image");
  assert.equal(attachmentTypeLabel("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x.docx"), "Word document");
  assert.equal(attachmentTypeLabel("application/zip", "notes.zip"), "ZIP file");
  assert.equal(attachmentSizeLabel(614), "614 B");
  assert.equal(attachmentSizeLabel(37172), "36 KB");
  assert.equal(attachmentSizeLabel(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(attachmentSizeLabel(0), "");
});
