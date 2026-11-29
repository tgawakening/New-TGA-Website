import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// CSS modules are compiled by Next; give the renderer stable class names here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as { _extensions: Record<string, (m: { exports: unknown }) => void> };
Module._extensions[".css"] = (m) => { m.exports = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }); };

test("chronicle groups existing session resources, recordings and tasks in chronological class cards", async () => {
  const { Chronicle } = await import("../components/indigo/classroom/chronicle");
  const { classroomClock } = await import("../components/indigo/classroom/clock");
  const session = (id: string, title: string, date: string, phase: "past" | "upcoming") => ({ id, title, startsAt: new Date(date), durationMin: 90, phase, joinable: false, joinPath: `/join/${id}` });
  const html = renderToStaticMarkup(React.createElement(Chronicle, {
    base: "/seerah/classroom", now: new Date("2026-01-15T12:00:00Z"), clock: classroomClock("UTC"), completedIds: new Set<string>(),
    sessions: [session("later", "Class 02", "2026-02-01T12:00:00Z", "upcoming"), session("first", "Orientation", "2026-01-01T12:00:00Z", "past")] as never,
    lessons: [], nextSessionId: "later", recordings: [{ sessionId: "first", href: "/watch/first" }],
    externalRecordings: [{ id: "e", sessionId: "first", title: "Extra recording", url: "https://example.test/watch" }], standaloneRecordings: [{ id: "solo", title: "Standalone", description: null }],
    resources: [{ id: "r", sessionId: "first", title: "Class notes", href: "/resource/r", kind: "FILE", contentType: "application/pdf", sizeBytes: 1024, sessionTitle: "Orientation", publishedAt: null }],
    tasks: [{ id: "t", sessionId: "first", recordingId: null, externalRecordingId: null, title: "Reflection", submitted: true }, { id: "s", sessionId: null, recordingId: null, externalRecordingId: "solo", title: "Standalone task", submitted: false }],
  }));
  const first = html.indexOf("Orientation"), later = html.indexOf("Class 02"), solo = html.indexOf("Standalone");
  assert.ok(first >= 0 && first < later && later < solo);
  for (const text of ["Class notes", "Extra recording", "Reflection", "Submitted", "/watch/first", "/resource/r"]) assert.ok(html.indexOf(text) > first && html.indexOf(text) < later, text);
  assert.ok(html.indexOf("Standalone task") > solo);
  assert.match(html, /Not submitted/);
  assert.match(html, /Recording available/);
  assert.match(html, /Up next/);
});
