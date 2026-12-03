"use client";

import * as React from "react";
import { MicIcon, SendIcon, SquareIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";

/* Record a voice note of up to 60 seconds in the browser (MediaRecorder),
 * listen back, then send. Stops by itself at 60 s. */

export const VOICE_NOTE_LIMIT_S = 60;

const PREFERRED = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

export function VoiceNoteRecorder({ onSend }: { onSend: (audio: Blob, durationMs: number) => Promise<boolean> }) {
  const [state, setState] = React.useState<"idle" | "recording" | "ready" | "sending" | "unsupported">("idle");
  const [elapsed, setElapsed] = React.useState(0);
  const [clip, setClip] = React.useState<{ blob: Blob; url: string; ms: number } | null>(null);
  const [error, setError] = React.useState("");
  const recorder = React.useRef<MediaRecorder | null>(null);
  const started = React.useRef(0);
  const timer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => () => {
    window.clearInterval(timer.current);
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);
  React.useEffect(() => () => {
    if (clip) URL.revokeObjectURL(clip.url);
  }, [clip]);

  const stop = React.useCallback(() => {
    window.clearInterval(timer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const start = async () => {
    setError("");
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState("unsupported");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = PREFERRED.find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 48000 } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const ms = Math.min(Date.now() - started.current, VOICE_NOTE_LIMIT_S * 1000);
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        setClip({ blob, url: URL.createObjectURL(blob), ms });
        setState("ready");
      };
      recorder.current = rec;
      started.current = Date.now();
      setElapsed(0);
      rec.start();
      setState("recording");
      timer.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - started.current) / 1000);
        setElapsed(s);
        if (s >= VOICE_NOTE_LIMIT_S) stop();
      }, 250);
    } catch {
      setError("The microphone is not available. Check your browser's permission and try again.");
      setState("idle");
    }
  };

  const send = async () => {
    if (!clip) return;
    setState("sending");
    if (await onSend(clip.blob, clip.ms)) {
      setClip(null);
      setState("idle");
    } else setState("ready");
  };

  if (state === "unsupported") return <p className="text-sm text-muted-foreground">This browser cannot record audio. Try Chrome, Edge or Safari.</p>;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        {state === "recording" ? (
          <>
            <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={stop}>
              <SquareIcon aria-hidden="true" className="fill-current" /> Stop
            </Button>
            <span className="flex items-center gap-2 text-sm font-semibold tabular-nums" aria-live="polite">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-destructive motion-safe:animate-[app-live-pulse_1.2s_ease-in-out_infinite]" />
              Recording {String(Math.floor(elapsed / 60)).padStart(1, "0")}:{String(elapsed % 60).padStart(2, "0")} / 1:00
            </span>
          </>
        ) : clip ? (
          <>
            <audio src={clip.url} controls className="h-10 max-w-full flex-1" />
            <Button type="button" variant="ghost" size="icon" onClick={() => setClip(null)} disabled={state === "sending"}>
              <Trash2Icon aria-hidden="true" />
              <span className="sr-only">Discard recording</span>
            </Button>
            <Button type="button" size="sm" className="min-h-11" onClick={send} disabled={state === "sending"}>
              <SendIcon aria-hidden="true" /> {state === "sending" ? "Sending…" : "Send voice note"}
            </Button>
          </>
        ) : (
          <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={start}>
            <MicIcon aria-hidden="true" /> Record a voice note
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">Up to 60 seconds. The student hears it when you return their work.</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
