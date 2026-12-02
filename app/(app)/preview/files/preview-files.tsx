"use client";

import * as React from "react";
import type { PreviewPayload } from "@/lib/files/preview-payload";
import { FileTile } from "@/components/files/file-tile";
import { PreviewSourceProvider, type PreviewLoad, type PreviewSource } from "@/components/files/preview-source";
import { PreviewTheme } from "@/components/app/preview-theme";

/* DESIGN PREVIEW: the real FileTile + FileViewerSheet over sample files
 * (./sample/[name]). Never used outside /preview/files. */

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const sample = (name: string) => `/preview/files/sample/${name}`;

type Fixture = { tile: { title: string; filename: string; contentType: string; sizeBytes: number; detail: string }; payload: PreviewPayload };

const base = { message: null, canRetry: false, expiresIn: 600, deck: false, pageCount: null } as const;

const FIXTURES: Record<string, Fixture> = {
  notes: {
    tile: { title: "Reading notes: the Year of Sorrow", filename: "reading-notes.pdf", contentType: "application/pdf", sizeBytes: 1_240_000, detail: "Week 7" },
    payload: { ...base, id: "notes", title: "Reading notes: the Year of Sorrow", filename: "reading-notes.pdf", kind: "pdf", status: "READY", url: sample("notes.pdf"), pageCount: 2, downloadUrl: `${sample("notes.pdf")}?download=1` },
  },
  deck: {
    tile: { title: "Week 7 slides", filename: "Week 7 - The Year of Sorrow.pptx", contentType: PPTX, sizeBytes: 8_400_000, detail: "Week 7" },
    payload: { ...base, id: "deck", title: "Week 7 slides", filename: "Week 7 - The Year of Sorrow.pptx", kind: "pdf", deck: true, status: "READY", url: sample("deck.pdf"), pageCount: 6, downloadUrl: `${sample("deck.pdf")}?download=1` },
  },
  doc: {
    tile: { title: "Week 7 handout", filename: "week-7-handout.docx", contentType: DOCX, sizeBytes: 420_000, detail: "Week 7" },
    payload: { ...base, id: "doc", title: "Week 7 handout", filename: "week-7-handout.docx", kind: "pdf", status: "READY", url: sample("doc.pdf"), pageCount: 3, downloadUrl: null },
  },
  photo: {
    tile: { title: "Map of the journey to Ta'if", filename: "journey-map.png", contentType: "image/png", sizeBytes: 690_000, detail: "Week 7" },
    payload: { ...base, id: "photo", title: "Map of the journey to Ta'if", filename: "journey-map.png", kind: "image", status: "READY", url: sample("photo.png"), downloadUrl: `${sample("photo.png")}?download=1` },
  },
  pending: {
    tile: { title: "Week 8 slides", filename: "Week 8 - Hijrah.pptx", contentType: PPTX, sizeBytes: 12_100_000, detail: "Week 8" },
    payload: { ...base, id: "pending", title: "Week 8 slides", filename: "Week 8 - Hijrah.pptx", kind: "office", deck: true, status: "PENDING", url: null, downloadUrl: `${sample("deck.pdf")}?download=1` },
  },
  failed: {
    tile: { title: "Seating plan", filename: "seating-plan.docx", contentType: DOCX, sizeBytes: 98_000, detail: "Whole cohort" },
    payload: { ...base, id: "failed", title: "Seating plan", filename: "seating-plan.docx", kind: "office", status: "FAILED", message: "The document could not be converted.", url: null, downloadUrl: `${sample("doc.pdf")}?download=1`, canRetry: true },
  },
};

const THUMBS: Record<string, string> = { notes: "thumb-notes.png", deck: "thumb-deck.png", doc: "thumb-doc.png", photo: "thumb-photo.png" };

const SOURCE: PreviewSource = {
  async load(id) {
    const fixture = FIXTURES[id];
    await new Promise((resolve) => setTimeout(resolve, 250));
    return fixture ? ({ state: "ready", data: fixture.payload } satisfies PreviewLoad) : { state: "error", message: "Not found." };
  },
  async retry() {
    return false;
  },
  thumbnail: (id) => (THUMBS[id] ? sample(THUMBS[id]) : "/preview/files/sample/none.png"),
};

export function PreviewFiles({ open, theme, dark }: { open: string | null; theme: "light" | "dark" | null; dark: boolean }) {
  return (
    <PreviewSourceProvider value={SOURCE}>
      <PreviewTheme theme={theme} />
      <ul className="grid gap-3 md:grid-cols-2">
        {Object.entries(FIXTURES).map(([id, fixture]) => (
          <li key={id}>
            <FileTile id={id} dark={dark} defaultOpen={open === id} {...fixture.tile} />
          </li>
        ))}
      </ul>
    </PreviewSourceProvider>
  );
}
