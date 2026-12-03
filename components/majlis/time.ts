"use client";

import * as React from "react";

/* Times in the reader's own zone. The server renders in UTC (it can't know
 * the reader's zone), the first client render matches it so hydration is
 * clean, then everything re-renders once in local time. Client-side
 * navigations skip straight to local time. */

const subscribe = () => () => {};
export function useTimeZone(): string | undefined {
  const hydrated = React.useSyncExternalStore(subscribe, () => true, () => false);
  return hydrated ? undefined : "UTC";
}

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(kind: "clock" | "day" | "weekday" | "short" | "ymd", tz: string | undefined) {
  const key = `${kind}|${tz ?? ""}`;
  let f = cache.get(key);
  if (!f) {
    const base = { timeZone: tz };
    f =
      kind === "clock" ? new Intl.DateTimeFormat("en-GB", { ...base, hour: "2-digit", minute: "2-digit" })
      : kind === "day" ? new Intl.DateTimeFormat("en-GB", { ...base, weekday: "long", day: "numeric", month: "long" })
      : kind === "weekday" ? new Intl.DateTimeFormat("en-GB", { ...base, weekday: "short" })
      : kind === "short" ? new Intl.DateTimeFormat("en-GB", { ...base, day: "numeric", month: "short" })
      : new Intl.DateTimeFormat("en-CA", { ...base, year: "numeric", month: "2-digit", day: "2-digit" });
    cache.set(key, f);
  }
  return f;
}

/** Calendar day number in the zone, for "same day" and "days ago". */
function dayNumber(d: Date, tz: string | undefined) {
  const [y, m, day] = fmt("ymd", tz).format(d).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, day) / 86_400_000);
}

export const clock = (iso: string, tz: string | undefined) => fmt("clock", tz).format(new Date(iso));
export const sameDay = (a: string, b: string, tz: string | undefined) => dayNumber(new Date(a), tz) === dayNumber(new Date(b), tz);

export function dayLabel(iso: string, now: Date, tz: string | undefined) {
  const diff = dayNumber(now, tz) - dayNumber(new Date(iso), tz);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return fmt("day", tz).format(new Date(iso));
}

/** Chat-style stamp: 14:21 today, "Yesterday", a weekday this week, then a date. */
export function stamp(iso: string, now: Date, tz: string | undefined) {
  const days = dayNumber(now, tz) - dayNumber(new Date(iso), tz);
  if (days <= 0) return clock(iso, tz);
  if (days === 1) return "Yesterday";
  if (days < 7) return fmt("weekday", tz).format(new Date(iso));
  return fmt("short", tz).format(new Date(iso));
}
