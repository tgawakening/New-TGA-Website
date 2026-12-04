"use client";

import * as React from "react";
import { Mushir, type MushirEntry, type MushirTransport } from "@/components/mushir/mushir";
import type { MushirConfigResponse } from "@/lib/mushir/types";
import { previewMushirAsk } from "./actions";

/** Mushir wired to the preview's server action (real pipeline, stand-in model). */
export function PreviewMushir({
  view,
  config,
  entries,
  open,
  llm,
  capped,
  send,
}: {
  view: string;
  config: MushirConfigResponse;
  entries: MushirEntry[];
  open: boolean;
  llm: boolean;
  capped: boolean;
  /** "fail": every send fails; "hang": every send stays in flight. */
  send?: "fail" | "hang";
}) {
  const transport = React.useMemo<MushirTransport>(
    () => ({
      config: async () => config,
      ask: (body) => {
        if (send === "fail") return new Promise((_, reject) => setTimeout(() => reject(new Error("Mushir couldn't answer just now.")), 600));
        if (send === "hang") return new Promise(() => {});
        return previewMushirAsk(view, body, { llm, capped });
      },
    }),
    [config, view, llm, capped, send],
  );
  return <Mushir transport={transport} defaultOpen={open} initialEntries={entries} />;
}
