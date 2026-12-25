import "server-only";
import type { LmsSession, ZoomHost } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SIRAH_BATCH, SIRAH_SLUG } from "@/lib/sirah/catalog";
import { sirahEnrolmentAllows } from "@/lib/sirah/classroom";
import { canAccessSirahWithPlan } from "@/services/sirah-plan-access.service";

/**
 * Who may join or start a live session.
 *
 * Students: the existing Sīrah rule (paid + active) used by the classroom and
 * /seerah/lms (sirahEnrolmentAllows over the latest non-archived Sīrah order
 * and the legacy Enrollment, with canAccessSirah deciding whether the order
 * grants access), then scoped to the session's cohort: the order's batchCode
 * must equal LmsSession.cohortId. A student admitted only by a legacy
 * Enrollment (no order) belongs to the catalog batch, SIRAH_BATCH, since
 * legacy enrolments predate cohorts.
 */

export { JOIN_OPENS_MINUTES_BEFORE } from "./join-window";
import { JOIN_OPENS_MINUTES_BEFORE } from "./join-window";

export type JoinWindow = "not_open" | "open" | "ended";

/** Open from JOIN_OPENS_MINUTES_BEFORE (10) minutes before startsAt until startsAt + durationMin (exclusive). */
export function joinWindow(session: Pick<LmsSession, "startsAt" | "durationMin">, now = new Date()): JoinWindow {
  const opens = session.startsAt.getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000;
  const ends = session.startsAt.getTime() + session.durationMin * 60_000;
  if (now.getTime() < opens) return "not_open";
  if (now.getTime() >= ends) return "ended";
  return "open";
}

/**
 * Whether an enrolled student may join now. Zoom's own state wins over the
 * clock: once the host has started the meeting (status LIVE, from the
 * meeting.started webhook) the class is open, even before the scheduled
 * window or past the scheduled end (an overrun); once Zoom reports it ENDED it
 * is closed. Otherwise the scheduled window decides. Cancelled sessions are
 * handled by the callers before this.
 */
export function studentJoinWindow(
  session: Pick<LmsSession, "startsAt" | "durationMin" | "status">,
  now = new Date(),
): JoinWindow {
  if (session.status === "LIVE") return "open";
  if (session.status === "ENDED") return "ended";
  return joinWindow(session, now);
}

export const joinOpensAt = (session: Pick<LmsSession, "startsAt">) =>
  new Date(session.startsAt.getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000);

/** The paid + active rule for this user, plus the cohort it applies to. */
export async function sirahStudentCohortAccess(userId: string, now = new Date()) {
  const [enrollment, order] = await Promise.all([
    prisma.enrollment.findFirst({ where: { userId, course: { slug: SIRAH_SLUG } }, select: { status: true, registrationId: true } }),
    prisma.sirahOrder.findFirst({ where: { userId, course: { slug: SIRAH_SLUG }, archivedAt: null }, orderBy: { createdAt: "desc" } }),
  ]);
  const allowed = sirahEnrolmentAllows({ enrollment, order, orderGrantsAccess: order ? await canAccessSirahWithPlan(order, now) : false });
  return { allowed, cohortId: allowed ? (order?.batchCode ?? SIRAH_BATCH) : null };
}

export async function studentMayJoinCohort(userId: string, cohortId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(userId, now);
  return access.allowed && access.cohortId === cohortId;
}

/** The session's assigned host: the signed-in account the active ZoomHost
 * is pinned to (host.userId, set when that teacher changed their sign-in
 * email), or, for a host not pinned to an account, the account whose email is
 * the host's email. A pinned host is never matched by email, so an address a
 * teacher has moved away from carries no host access. */
export function isAssignedHost(identity: { id: string; email: string } | null, host: Pick<ZoomHost, "email" | "active" | "userId">) {
  if (!identity || !host.active) return false;
  const pinned = pinnedAccount(host);
  if (pinned) return pinned === identity.id;
  return identity.email.trim().toLowerCase() === host.email.trim().toLowerCase();
}

/** Whether an address would make its account a host by email alone: an
 * unpinned ZoomHost (active or not) carries it. Such an address cannot be
 * taken as a new sign-in email. */
export function emailMatchesUnpinnedHost(email: string, hosts: Pick<ZoomHost, "email" | "userId">[]) {
  const wanted = email.trim().toLowerCase();
  return hosts.some((host) => !pinnedAccount(host) && host.email.trim().toLowerCase() === wanted);
}

/** The account a host is pinned to, or null: only a non-empty id counts. */
function pinnedAccount(host: Pick<ZoomHost, "userId">) {
  return typeof host.userId === "string" && host.userId ? host.userId : null;
}

/** Only redirect to Zoom's own HTTPS hosts, whatever the stored or fetched URL says. */
export function isZoomUrl(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && ["zoom.us", "zoomgov.com"].some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

/** An ordinary participant link (https://<zoom host>/j/<number>?pwd=...): never
 * a start link (/s/...), and carrying no host token (zak). */
export function isPlainJoinUrl(value: string) {
  if (!isZoomUrl(value)) return false;
  const url = new URL(value);
  return /^\/j\/\d+\/?$/.test(url.pathname) && ![...url.searchParams.keys()].some((key) => key.toLowerCase() === "zak");
}

/** The name a staff member shows in Zoom: their TGA name, else the part of
 * their email before "@", else a generic label (admin-token access). */
export function staffDisplayName(identity: { fullName?: string | null; email: string } | null) {
  const name = identity?.fullName?.trim() || identity?.email.split("@")[0]?.trim();
  return name || "TGA staff";
}

/**
 * Zoom web-client guest join link carrying a display name, built from the
 * meeting's ordinary join_url (https://<host>/j/<number>?pwd=<pwd>):
 * https://app.zoom.us/wc/<number>/join?pwd=<pwd>&un=<base64url(name)>.
 * Zoom pre-fills the name from `un` only for a browser NOT signed in to a
 * Zoom account; a signed-in Zoom session always joins as that account.
 * Returns null when the join_url has no meeting number.
 */
export function namedGuestJoinUrl(joinUrl: string, displayName: string, meetingId?: string | null) {
  let url: URL;
  try {
    url = new URL(joinUrl);
  } catch {
    return null;
  }
  const number = (meetingId ?? url.pathname.match(/\/(?:j|w|wc)\/(\d{9,12})(?:\/|$)/)?.[1] ?? "").replace(/\D/g, "");
  if (!number) return null;
  const guest = new URL(`https://app.zoom.us/wc/${number}/join`);
  const pwd = url.searchParams.get("pwd");
  if (pwd) guest.searchParams.set("pwd", pwd);
  guest.searchParams.set("un", Buffer.from(displayName, "utf8").toString("base64url"));
  return guest.toString();
}
