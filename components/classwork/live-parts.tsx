"use client";

import * as React from "react";
import { CheckCircle2Icon, ExternalLinkIcon, PlayIcon, VideoIcon } from "lucide-react";
import type { RecordingInfo } from "@/lib/classwork/live-classes";
import { JOIN_OPENS_MINUTES_BEFORE } from "@/lib/lms/join-window";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useNow } from "@/components/app/countdown";
import { useRegisterPlayer, type PlayerControl } from "@/components/notes/player-control";
import { BunnyPlayer, PINNED_VIDEO } from "./bunny-player";
import { PlayBadge, RecordingThumb, ThumbPlaceholder } from "./recording-thumb";

/* Client pieces of Live Classes. Join links go to the existing join route,
 * which resolves the Zoom link server-side for the enrolled student and
 * re-checks the window; this button only reflects it. */

export function JoinButton({ href, startsAt, live, size = "lg", className, track = true }: { href: string; startsAt: string; live?: boolean; size?: "lg" | "default" | "sm"; className?: string; track?: boolean }) {
  const now = useNow();
  const opens = new Date(startsAt).getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000;
  const open = live || (now !== null && now >= opens);
  if (!open)
    return (
      <Button size={size} variant="secondary" disabled className={className}>
        <VideoIcon aria-hidden="true" /> Join opens {JOIN_OPENS_MINUTES_BEFORE} min before
      </Button>
    );
  return (
    <Button asChild size={size} variant={live ? "live" : "default"} className={className}>
      <a href={href} target="_blank" rel="noopener noreferrer" data-track={track ? "join" : undefined}>
        <VideoIcon aria-hidden="true" /> {live ? "Join now" : "Join class"}
        <ExternalLinkIcon aria-hidden="true" className="opacity-70" />
      </a>
    </Button>
  );
}

async function report(key: string, position: number, duration?: number, ended?: boolean) {
  try {
    const response = await fetch("/api/classwork/watch", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ key, position, duration, ended }) });
    return response.ok ? ((await response.json()) as { watched: boolean }).watched : false;
  } catch {
    return false;
  }
}

/** Plays a recording: Zoom copies as HTML5 video over the signed play route,
 * Bunny through a freshly signed embed, public links in a new tab. Reports
 * progress for the "watched" tick (at 90 %, or a manual mark). */
export function RecordingPlayer({ recording, title, track = true }: { recording: RecordingInfo; title: string; track?: boolean }) {
  const [watched, setWatched] = React.useState(recording.watched);
  const last = React.useRef(0);
  const [embed, setEmbed] = React.useState<{ src?: string; error?: string } | null>(null);

  const video = React.useRef<HTMLVideoElement>(null);
  const bunny = React.useRef<PlayerControl | null>(null);
  const jump = React.useRef<number | null>(null);

  const openBunny = () => {
    if (recording.kind !== "bunny" || embed?.src) return;
    setEmbed({});
    fetch(recording.embed, { cache: "no-store", credentials: "same-origin" })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
        setEmbed(r.ok && body.src?.startsWith("https://iframe.mediadelivery.net/") ? { src: body.src } : { error: body.error ?? "This recording cannot be played right now." });
      })
      .catch(() => setEmbed({ error: "This recording cannot be played right now." }));
  };

  useRegisterPlayer({
    time: async () => (recording.kind === "video" ? (video.current?.currentTime ?? null) : ((await bunny.current?.time()) ?? null)),
    seek: (seconds) => {
      if (recording.kind === "video") {
        if (!video.current) return;
        video.current.currentTime = seconds;
        void video.current.play().catch(() => undefined);
      } else if (bunny.current) bunny.current.seek(seconds);
      else {
        jump.current = seconds;
        openBunny();
      }
    },
  });

  const mark = async () => {
    if (!track) return setWatched(true);
    if (await report(recording.key, 0, undefined, true)) setWatched(true);
  };

  return (
    <div className="flex flex-col gap-3 max-lg:group-data-notes-open/ws:gap-0">
      {recording.kind === "video" ? (
        <video
          ref={video}
          src={recording.src}
          controls
          playsInline
          preload="metadata"
          className={cn("aspect-video w-full rounded-lg bg-black shadow-card", PINNED_VIDEO)}
          onLoadedMetadata={(e) => {
            if (recording.position > 10 && recording.position < e.currentTarget.duration - 10) e.currentTarget.currentTime = recording.position;
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!track || Date.now() - last.current < 15_000) return;
            last.current = Date.now();
            void report(recording.key, v.currentTime, v.duration).then((w) => w && setWatched(true));
          }}
          onEnded={(e) => track && void report(recording.key, e.currentTarget.duration, e.currentTarget.duration, true).then((w) => w && setWatched(true))}
        >
          Your browser cannot play this recording.
        </video>
      ) : recording.kind === "bunny" ? (
        embed?.src ? (
          <BunnyPlayer
            key={embed.src}
            src={embed.src}
            title={title}
            onControl={(control) => {
              bunny.current = control;
              if (control && jump.current !== null) control.seek(jump.current);
              if (control) jump.current = null;
            }}
          />
        ) : (
          <button
            type="button"
            onClick={openBunny}
            className={cn("group relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-black shadow-card", PINNED_VIDEO)}
          >
            <RecordingThumb src={recording.thumbnail} className="absolute inset-0 h-full w-full object-cover">
              <span className="absolute inset-0 bg-hero text-hero-foreground">
                <ThumbPlaceholder />
              </span>
            </RecordingThumb>
            <PlayBadge size="lg" />
            <span className="sr-only">Play {title}</span>
          </button>
        )
      ) : (
        <Button asChild variant="secondary" size="lg" className="self-start">
          <a href={recording.href} target="_blank" rel="noopener noreferrer" onClick={() => void mark()}>
            <PlayIcon aria-hidden="true" /> Watch the recording <ExternalLinkIcon aria-hidden="true" />
          </a>
        </Button>
      )}
      {embed?.error && (
        <p role="alert" className="text-sm text-destructive">
          {embed.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 max-lg:group-data-notes-open/ws:hidden">
        {watched ? (
          <span className="inline-flex items-center gap-1.5 text-base font-semibold text-success">
            <CheckCircle2Icon className="size-5" aria-hidden="true" /> Watched
          </span>
        ) : recording.kind !== "video" ? (
          <Button variant="ghost" size="sm" className={cn("min-h-11")} onClick={() => void mark()}>
            <CheckCircle2Icon aria-hidden="true" /> Mark as watched
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">Ticks itself off once you have watched most of it.</span>
        )}
      </div>
    </div>
  );
}
