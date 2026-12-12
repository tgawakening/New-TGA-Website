"use client";

import * as React from "react";
import { RotateCcwIcon, RotateCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/* The Bunny Stream embed with our own 10-second skip controls. Bunny's frame
 * is cross-origin, so seeking goes through its player.js bridge (postMessage).
 * The controls appear only once the bridge is ready; if the script is blocked
 * or fails, the video plays exactly as it would without them. */

const PLAYER_JS = "https://assets.mediadelivery.net/playerjs/player-0.1.0.min.js";
const SKIP_SECONDS = 10;

type BridgePlayer = {
  loaded?: boolean;
  on(event: "ready", callback: () => void): void;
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

/** Give it `key={src}`, so each recording gets its own frame and bridge. */
export function BunnyPlayer({ src, title }: { src: string; title: string }) {
  const iframe = React.useRef<HTMLIFrameElement>(null);
  const frameLoaded = React.useRef(false);
  const player = React.useRef<BridgePlayer | null>(null);
  const pending = React.useRef(0);
  const [ready, setReady] = React.useState(false);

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
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
      // player.js has no destroy(); its window listener stays, so silence it.
      if (bridge) bridge.receive = () => false;
      player.current = null;
      setReady(false);
    };
  }, []);

  const skip = (seconds: number) => {
    const current = player.current;
    if (!current) return;
    // Reading the time is a round trip, so skips made meanwhile add up
    // instead of all starting from the same moment.
    pending.current += seconds;
    current.getCurrentTime((time) => {
      if (!pending.current) return;
      const target = Math.max(0, time + pending.current);
      pending.current = 0;
      current.setCurrentTime(target);
    });
  };

  return (
    <div
      role="group"
      aria-label={`Player: ${title}`}
      tabIndex={ready ? 0 : undefined}
      className="flex flex-col gap-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
      onKeyDown={(event) => {
        if (!ready || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        skip(event.key === "ArrowLeft" ? -SKIP_SECONDS : SKIP_SECONDS);
      }}
    >
      <iframe
        ref={iframe}
        src={src}
        title={title}
        onLoad={() => {
          frameLoaded.current = true;
        }}
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        className="aspect-video w-full rounded-lg border-0 bg-black shadow-card"
      />
      {ready && (
        <div className="flex items-center justify-center gap-3">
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
