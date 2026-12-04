"use client";

import * as React from "react";
import type { PreviewPayload } from "@/lib/files/preview-payload";

/* Where the viewer gets its data. Always the access-checked API in the app;
 * the design preview (/preview/files) swaps in sample data. */

export type PreviewLoad = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: PreviewPayload };

export type PreviewSource = {
  load: (id: string) => Promise<PreviewLoad>;
  retry: (id: string) => Promise<boolean>;
  thumbnail: (id: string) => string;
};

export async function loadFromApi(id: string): Promise<PreviewLoad> {
  try {
    const response = await fetch(`/api/files/${encodeURIComponent(id)}/preview-url`, { cache: "no-store", credentials: "same-origin" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { state: "error", message: body.error || "This file could not be opened." };
    return { state: "ready", data: body as PreviewPayload };
  } catch {
    return { state: "error", message: "You seem to be offline. Check your connection and try again." };
  }
}

const API: PreviewSource = {
  load: loadFromApi,
  async retry(id) {
    try {
      const response = await fetch(`/api/files/${encodeURIComponent(id)}/retry-preview`, { method: "POST", credentials: "same-origin" });
      return response.ok;
    } catch {
      return false;
    }
  },
  thumbnail: (id) => `/api/files/${encodeURIComponent(id)}/thumbnail`,
};

/** A student's submitted task files (Phase 3): same contract, classwork endpoints. */
export const SUBMISSION_SOURCE: PreviewSource = {
  async load(id) {
    try {
      const response = await fetch(`/api/classwork/files/${encodeURIComponent(id)}/preview-url`, { cache: "no-store", credentials: "same-origin" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return { state: "error", message: body.error || "This file could not be opened." };
      return { state: "ready", data: body as PreviewPayload };
    } catch {
      return { state: "error", message: "You seem to be offline. Check your connection and try again." };
    }
  },
  async retry(id) {
    try {
      return (await fetch(`/api/classwork/files/${encodeURIComponent(id)}/retry-preview`, { method: "POST", credentials: "same-origin" })).ok;
    } catch {
      return false;
    }
  },
  thumbnail: (id) => `/api/classwork/files/${encodeURIComponent(id)}/thumbnail`,
};

/** The same contract served from another access-checked base path. */
function apiSource(base: string, retry: boolean): PreviewSource {
  return {
    async load(id) {
      try {
        const response = await fetch(`${base}/${encodeURIComponent(id)}/preview-url`, { cache: "no-store", credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) return { state: "error", message: body.error || "This file could not be opened." };
        return { state: "ready", data: body as PreviewPayload };
      } catch {
        return { state: "error", message: "You seem to be offline. Check your connection and try again." };
      }
    },
    async retry(id) {
      if (!retry) return false;
      try {
        return (await fetch(`${base}/${encodeURIComponent(id)}/retry-preview`, { method: "POST", credentials: "same-origin" })).ok;
      } catch {
        return false;
      }
    },
    thumbnail: (id) => `${base}/${encodeURIComponent(id)}/thumbnail`,
  };
}

/** Files shared in the Majlis (Phase 5). */
export const MESSAGE_SOURCE: PreviewSource = apiSource("/api/majlis/files", true);
/** A sponsored student's submitted files, read-only for their sponsor (Phase 5). */
export const SPONSOR_SOURCE: PreviewSource = apiSource("/api/sponsor/files", false);
/** Files in a student's own class notes (the student, and staff / the class's teacher). */
export const NOTE_SOURCE: PreviewSource = apiSource("/api/classwork/notes/files", true);

/** Resource files (Resources & notices), for places inside another source. */
export const RESOURCE_SOURCE: PreviewSource = API;

const SourceContext = React.createContext<PreviewSource>(API);
export const PreviewSourceProvider = SourceContext.Provider;
export const usePreviewSource = () => React.useContext(SourceContext);
