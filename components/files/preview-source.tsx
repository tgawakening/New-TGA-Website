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

const SourceContext = React.createContext<PreviewSource>(API);
export const PreviewSourceProvider = SourceContext.Provider;
export const usePreviewSource = () => React.useContext(SourceContext);
