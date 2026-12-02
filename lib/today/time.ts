import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import type { SessionPhase } from "@/lib/lms/schedule";
import type { ClassItem } from "./types";

/** Midnight-to-midnight of `now`'s calendar day in `timeZone`, as UTC instants. */
export function zonedDayRange(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const wallAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = wallAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  const start = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export function toClassItem(
  session: { id: string; title: string; startsAt: Date; durationMin: number; phase: SessionPhase; cohortId?: string },
  clock: ClassroomClock,
  href: string,
  joinable?: boolean,
): ClassItem {
  return {
    id: session.id,
    title: session.title,
    startsAt: session.startsAt.toISOString(),
    phase: session.phase,
    when: clock.longDate.format(session.startsAt),
    time: clock.time.format(session.startsAt),
    durationMin: session.durationMin,
    href,
    joinable,
    cohort: session.cohortId,
  };
}
