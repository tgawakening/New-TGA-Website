"use client";

import * as React from "react";
import { toast } from "sonner";

/* Ticks once a second on the client. The server (and the first client paint)
 * shows nothing, so there is no hydration mismatch; screen readers get the
 * fixed start time from the card instead of a number changing every second. */

function subscribe(callback: () => void) {
  const id = window.setInterval(callback, 1000);
  return () => window.clearInterval(id);
}
const getNow = () => Math.floor(Date.now() / 1000) * 1000;
const getServerNow = () => null;

export function useNow() {
  return React.useSyncExternalStore(subscribe, getNow, getServerNow);
}

export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function Countdown({ startsAt, className, notify = false }: { startsAt: string; className?: string; notify?: boolean }) {
  const now = useNow();
  const target = React.useMemo(() => new Date(startsAt).getTime(), [startsAt]);
  const started = now !== null && now >= target;
  const notified = React.useRef(false);

  React.useEffect(() => {
    if (notify && started && now !== null && now - target < 60_000 && !notified.current) {
      notified.current = true;
      toast("Your class is starting", { description: "Join when you are ready." });
    }
  }, [notify, started, now, target]);

  if (now === null) return <span className={className} aria-hidden="true">&nbsp;</span>;
  return (
    <span className={className} aria-hidden="true">
      {started ? "Starting now" : <span className="tabular-nums">{formatCountdown(target - now)}</span>}
    </span>
  );
}
