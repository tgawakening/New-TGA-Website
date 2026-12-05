"use client";

import * as React from "react";
import { Mushir, type MushirEntry, type MushirTransport } from "@/components/mushir/mushir";
import type { MushirConfigResponse } from "@/lib/mushir/types";
import { previewMushirAsk } from "./actions";

/** Mushir wired to the preview's server action (real pipeline, stand-in model, simulated streaming). */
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
      ask: (body, options) => {
        if (send === "fail") return new Promise((_, reject) => setTimeout(() => reject(new Error("Mushir couldn't answer just now.")), 600));
        if (send === "hang") return new Promise(() => {});
        return previewMushirAsk(view, body, { llm, capped }).then(async (reply) => {
          // The preview's stand-in model can't stream through a server action,
          // so a model answer is played out word by word to show the real panel's streaming.
          if (reply.mode !== "llm" || !options?.onText) return reply;
          const words = reply.reply.match(/\s*\S+/g) ?? [reply.reply];
          let text = "";
          await new Promise((r) => setTimeout(r, 700));
          for (const word of words) {
            text += word;
            options.onText(text);
            await new Promise((r) => setTimeout(r, 35 + Math.random() * 45));
          }
          return reply;
        });
      },
    }),
    [config, view, llm, capped, send],
  );
  return <Mushir transport={transport} defaultOpen={open} initialEntries={entries} />;
}
