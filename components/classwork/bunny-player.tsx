"use client";

import * as React from "react";
import { RotateCcwIcon, RotateCwIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type { PlayerControl } from "@/components/notes/player-control";

/* The Bunny Stream embed with our own 10-second skip controls. Bunny's frame
 * is cross-origin, so seeking goes through its player.js bridge (postMessage).
 * The controls appear only once the bridge is ready; if the script is blocked
 * or fails, the video plays exactly as it would without them.
 *
 * On touch screens, a double tap on the left or right of the video skips too,
 * and a single tap there plays or pauses. Fullscreen belongs to Bunny's frame,
 * so there its own 10-second controls do the skipping. */

const PLAYER_JS = "https://assets.mediadelivery.net/playerjs/player-0.1.0.min.js";
/** While notes are open on a phone the video is pinned above them, and gives
 * up some height when the keyboard leaves little room (components/notes). */
export const PINNED_VIDEO = "max-lg:group-data-notes-open/ws:max-h-[calc(var(--notes-height,100dvh)*0.38)] max-lg:group-data-notes-open/ws:rounded-none landscape:max-lg:group-data-notes-open/ws:max-h-none";
const SKIP_SECONDS = 10;
const DOUBLE_TAP_MS = 300;

type BridgePlayer = {
  loaded?: boolean;
  on(event: "ready" | "play", callback: () => void): void;
  play(): void;
  pause(): void;
  getPaused(callback: (paused: boolean) => void): void;
  getDuration(callback: (seconds: number) => void): void;
  getCurrentTime(callback: (seconds: number) => void): void;
  setCurrentTime(seconds: number): void;
  receive(event: MessageEvent): unknown;
};

declare global {
  interface Window {
    playerjs?: { Player: new (iframe: HTMLIFrameElement) => BridgePlayer };
  }
}

let script: Promise<void> | null = null;

/** Adds Bunny's player.js to the page once. A failed load can be retried by the next player. */
function loadPlayerJs() {
  if (window.playerjs) return Promise.resolve();
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = PLAYER_JS;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      tag.remove();
      script = null;
      reject(new Error("player.js did not load"));
    };
    document.head.append(tag);
  });
  return script;
}

const COARSE_POINTER = "(pointer: coarse)";
const subscribePointer = (notify: () => void) => {
  const query = window.matchMedia(COARSE_POINTER);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useCoarsePointer = () => React.useSyncExternalStore(subscribePointer, () => window.matchMedia(COARSE_POINTER).matches, () => false);

type Side = "back" | "forward";

/** The pill that confirms a double tap, then fades. Opacity only, so it is fine with reduced motion. */
function SkipPill({ side, onDone }: { side: Side; onDone: () => void }) {
  const pill = React.useRef<HTMLSpanElement>(null);
  const done = React.useEffectEvent(onDone);
  React.useEffect(() => {
    const fade = pill.current?.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 500, easing: "ease-out", fill: "forwards" });
    if (fade) fade.onfinish = () => done();
    return () => fade?.cancel();
  }, []);
  return (
    <span ref={pill} data-skip-pill={side} className="rounded-full bg-[rgba(20,22,17,0.6)] px-4 py-2 text-base font-semibold text-[#d9ad4a] ring-1 ring-[#d9ad4a]">
      {side === "back" ? `« ${SKIP_SECONDS}` : `${SKIP_SECONDS} »`}
    </span>
  );
}

/** Tap zones over the left and right thirds of the video. The middle and the
 * bottom control bar stay uncovered, so Bunny's own controls keep working. */
function TapZones({ onSkip, onToggle }: { onSkip: (side: Side) => void; onToggle: () => void }) {
  const waiting = React.useRef<{ side: Side; timer: number } | null>(null);
  const [pill, setPill] = React.useState<{ side: Side; id: number } | null>(null);

  React.useEffect(
    () => () => {
      if (waiting.current) window.clearTimeout(waiting.current.timer);
      waiting.current = null;
    },
    [],
  );

  const tap = (side: Side) => {
    const first = waiting.current;
    if (first) window.clearTimeout(first.timer);
    waiting.current = null;
    if (first?.side === side) {
      onSkip(side);
      setPill((last) => ({ side, id: (last?.id ?? 0) + 1 }));
      return;
    }
    // Only a single tap once no second tap has followed.
    const timer = window.setTimeout(() => {
      waiting.current = null;
      onToggle();
    }, DOUBLE_TAP_MS);
    waiting.current = { side, timer };
  };

  // Hidden from assistive technology: the buttons below do the same by name.
  return (["back", "forward"] as const).map((side) => (
    <div
      key={side}
      aria-hidden="true"
      data-tap-zone={side}
      onClick={() => tap(side)}
      className={cn(
        "absolute top-0 flex h-[min(70%,calc(100%-60px))] w-1/3 touch-manipulation items-center justify-center select-none [-webkit-tap-highlight-color:transparent]",
        side === "back" ? "left-0" : "right-0",
      )}
    >
      {pill?.side === side && <SkipPill key={pill.id} side={side} onDone={() => setPill(null)} />}
    </div>
  ));
}

/** Give it `key={src}`, so each recording gets its own frame and bridge.
 * `onControl` receives the way to read and set the time once the bridge is
 * ready (null when it goes); the frame itself never changes because of it. */
export function BunnyPlayer({ src, title, onControl }: { src: string; title: string; onControl?: (control: PlayerControl | null) => void }) {
  const iframe = React.useRef<HTMLIFrameElement>(null);
  const frameLoaded = React.useRef(false);
  const player = React.useRef<BridgePlayer | null>(null);
  const pending = React.useRef(0);
  /** A jump asked for before the first play, which some phones only honour after it. */
  const startAt = React.useRef<number | null>(null);
  const notifyControl = React.useEffectEvent((control: PlayerControl | null) => onControl?.(control));
  const [ready, setReady] = React.useState(false);
  const [started, setStarted] = React.useState(false);
  const coarse = useCoarsePointer();

  React.useEffect(() => {
    let active = true;
    let bridge: BridgePlayer | null = null;
    loadPlayerJs()
      .then(() => {
        if (!active || !iframe.current || !window.playerjs) return;
        bridge = new window.playerjs.Player(iframe.current);
        // player.js only talks to a frame whose load event it saw. If the
        // frame loaded before the script did, tell it so, or "ready" never comes.
        if (frameLoaded.current) bridge.loaded = true;
        bridge.on("ready", () => {
          if (!active) return;
          player.current = bridge;
          setReady(true);
          // The tap zones wait for the first play: until then a tap must reach
          // the frame itself, as phones may refuse to start a video from outside it.
          const start = () => {
            if (!active) return;
            setStarted(true);
            if (startAt.current !== null) bridge?.setCurrentTime(startAt.current);
            startAt.current = null;
          };
          bridge?.on("play", start);
          bridge?.getPaused((paused) => !paused && start());
          const ready = bridge;
          notifyControl({
            time: () =>
              new Promise((resolve) => {
                const timer = window.setTimeout(() => resolve(null), 1500);
                ready?.getCurrentTime((seconds) => {
                  window.clearTimeout(timer);
                  resolve(Number.isFinite(seconds) ? seconds : null);
                });
              }),
            seek: (seconds) => {
              ready?.getPaused((paused) => {
                if (paused) startAt.current = seconds;
                ready.setCurrentTime(seconds);
                if (paused) ready.play();
              });
            },
          });
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
      // player.js has no destroy(); its window listener stays, so silence it.
      if (bridge) bridge.receive = () => false;
      player.current = null;
      notifyControl(null);
      setReady(false);
      setStarted(false);
    };
  }, []);

  const skip = (seconds: number) => {
    const current = player.current;
    if (!current) return;
    // Reading the time is a round trip, so skips made meanwhile add up
    // instead of all starting from the same moment.
    pending.current += seconds;
    current.getCurrentTime((time) =>
      current.getDuration((duration) => {
        if (!pending.current) return;
        const end = duration > 0 ? duration : Infinity;
        const target = Math.min(end, Math.max(0, time + pending.current));
        pending.current = 0;
        current.setCurrentTime(target);
      }),
    );
  };

  const togglePlay = () => {
    const current = player.current;
    current?.getPaused((paused) => (paused ? current.play() : current.pause()));
  };

  return (
    <div
      role="group"
      aria-label={`Player: ${title}`}
      tabIndex={ready ? 0 : undefined}
      className="flex flex-col gap-3 rounded-lg outline-none max-lg:group-data-notes-open/ws:gap-0 max-lg:group-data-notes-open/ws:rounded-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
      onKeyDown={(event) => {
        if (!ready || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        skip(event.key === "ArrowLeft" ? -SKIP_SECONDS : SKIP_SECONDS);
      }}
    >
      <div className="relative">
        <iframe
          ref={iframe}
          src={src}
          title={title}
          onLoad={() => {
            frameLoaded.current = true;
          }}
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          className={cn("block aspect-video w-full rounded-lg border-0 bg-black shadow-card", PINNED_VIDEO)}
        />
        {ready && started && coarse && <TapZones onSkip={(side) => skip(side === "back" ? -SKIP_SECONDS : SKIP_SECONDS)} onToggle={togglePlay} />}
      </div>
      {ready && (
        <div className="flex items-center justify-center gap-3 max-lg:group-data-notes-open/ws:hidden">
          <Button variant="secondary" className="px-4" aria-label="Back 10 seconds" title="Back 10 seconds" onClick={() => skip(-SKIP_SECONDS)}>
            <RotateCcwIcon aria-hidden="true" /> 10
          </Button>
          <Button variant="secondary" className="px-4" aria-label="Forward 10 seconds" title="Forward 10 seconds" onClick={() => skip(SKIP_SECONDS)}>
            10 <RotateCwIcon aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
