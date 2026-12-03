"use client";

import * as React from "react";

/* The Majlis nav badge: short polling (no realtime), every 30 seconds while
 * the tab is visible, on focus, and straight after a conversation moves its
 * read marker (MAJLIS_READ_EVENT). Failures keep the last value. */

export const MAJLIS_READ_EVENT = "majlis:read";
const EVERY_MS = 30_000;

export function useMajlisUnread(enabled: boolean) {
  const [unread, setUnread] = React.useState(0);
  React.useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch("/api/majlis/unread", { cache: "no-store", credentials: "same-origin" });
        if (response.ok && !stopped) setUnread(Math.max(0, Number((await response.json()).unread) || 0));
      } catch {
        // Offline: keep the last count.
      }
    };
    const tick = async () => {
      if (!document.hidden) await load();
      if (!stopped) timer = setTimeout(tick, EVERY_MS);
    };
    void tick();
    const wake = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener(MAJLIS_READ_EVENT, wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener(MAJLIS_READ_EVENT, wake);
    };
  }, [enabled]);
  return unread;
}
