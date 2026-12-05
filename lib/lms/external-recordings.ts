import "server-only";
import { prisma } from "@/lib/prisma";
import { sirahStudentCohortAccess } from "./access";
import { cleanBunnyVideoId, verifyBunnyVideo } from "./bunny";
import { cleanHttpsUrl, cleanTitle, LmsContentError, studentContent } from "./content";
import { phaseOf } from "./schedule";

// Session links use the existing resource title, URL and visibility fields.
const EXTERNAL_RECORDING = "video/x-external-recording";

export async function externalRecordingsForSessions(sessionIds: string[], publishedOnly = false) {
  if (!sessionIds.length) return [];
  return prisma.lmsResource.findMany({
    where: { sessionId: { in: sessionIds }, kind: "LINK", contentType: EXTERNAL_RECORDING, ...(publishedOnly ? { visibility: "PUBLISHED" } : {}) },
    select: { id: true, sessionId: true, title: true, url: true, bunnyVideoId: true, visibility: true },
    orderBy: { createdAt: "asc" },
  });
}

export type RecordingSource = "bunny" | "link";

/**
 * A recording's source: a Bunny video keeps only its video ID (url empty);
 * a public link keeps only its URL. Bunny IDs are checked against the library.
 */
async function recordingSource(input: { source: RecordingSource; url: string; bunnyVideoId: string }) {
  const bunnyVideoId = input.source === "bunny" ? cleanBunnyVideoId(input.bunnyVideoId) : null;
  const url = bunnyVideoId ? null : cleanHttpsUrl(input.url);
  return { url, bunnyVideoId };
}

export async function studentExternalRecordings(userId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(userId, now);
  if (!access.allowed || !access.cohortId) return [];
  const sessions = await prisma.lmsSession.findMany({ where: { cohortId: access.cohortId }, select: { id: true } });
  return externalRecordingsForSessions(sessions.map((session) => session.id), true);
}

export async function addExternalRecording(input: { sessionId: string; title: string; source?: RecordingSource; url: string; bunnyVideoId?: string; published: boolean; actor: string }) {
  const title = cleanTitle(input.title);
  const { url, bunnyVideoId } = await recordingSource({ source: input.source ?? "link", url: input.url, bunnyVideoId: input.bunnyVideoId ?? "" });
  const session = await prisma.lmsSession.findUnique({ where: { id: input.sessionId }, select: { id: true, startsAt: true, durationMin: true, status: true } });
  if (!session || phaseOf(session) !== "past") throw new LmsContentError("External recordings can be added to past sessions only.");
  if (bunnyVideoId) await verifyBunnyVideo(bunnyVideoId);
  return prisma.lmsResource.create({
    data: { sessionId: session.id, title, url, bunnyVideoId, kind: "LINK", contentType: EXTERNAL_RECORDING, uploadedBy: input.actor.slice(0, 320), visibility: input.published ? "PUBLISHED" : "HIDDEN", publishedAt: input.published ? new Date() : null },
  });
}

export async function setExternalRecordingVisibility(id: string, sessionId: string, published: boolean) {
  const resource = await prisma.lmsResource.findFirst({ where: { id, sessionId, kind: "LINK", contentType: EXTERNAL_RECORDING } });
  if (!resource) throw new LmsContentError("That external recording no longer exists.");
  await prisma.lmsResource.update({ where: { id }, data: { visibility: published ? "PUBLISHED" : "HIDDEN", publishedAt: published ? (resource.publishedAt ?? new Date()) : null } });
}

/** Edit a session-linked recording's title and source (for example, convert a public link to a protected Bunny video). Visibility is unchanged. */
export async function updateExternalRecording(input: { id: string; sessionId: string; title: string; source: RecordingSource; url: string; bunnyVideoId: string }) {
  const title = cleanTitle(input.title);
  const { url, bunnyVideoId } = await recordingSource(input);
  const resource = await prisma.lmsResource.findFirst({ where: { id: input.id, sessionId: input.sessionId, kind: "LINK", contentType: EXTERNAL_RECORDING }, select: { id: true } });
  if (!resource) throw new LmsContentError("That external recording no longer exists.");
  if (bunnyVideoId) await verifyBunnyVideo(bunnyVideoId);
  await prisma.lmsResource.update({ where: { id: resource.id }, data: { title, url, bunnyVideoId } });
}

/** Admin preview: the Bunny video of any recording (published or hidden). Callers must be staff. */
export async function bunnyVideoForAdminPreview(resourceId: string) {
  const resource = await prisma.lmsResource.findFirst({ where: { id: resourceId, kind: "LINK", contentType: EXTERNAL_RECORDING, bunnyVideoId: { not: null } }, select: { bunnyVideoId: true } });
  return resource?.bunnyVideoId ?? null;
}

// Standalone links use the otherwise unused originalFilename field for their
// short description; the recording marker and empty scope distinguish them.
const standaloneWhere = { sessionId: null, cohortId: null, parentRecordingId: null, kind: "LINK" as const, contentType: EXTERNAL_RECORDING };

export async function standaloneRecordings(publishedOnly = false) {
  return prisma.lmsResource.findMany({
    where: { ...standaloneWhere, ...(publishedOnly ? { visibility: "PUBLISHED" as const } : {}) },
    select: { id: true, title: true, url: true, bunnyVideoId: true, originalFilename: true, visibility: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function studentStandaloneRecordings(userId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(userId, now);
  if (!access.allowed || !access.cohortId) return [];
  const recordings = await standaloneRecordings(true);
  const content = await studentContent(userId, now);
  return recordings.map((recording) => ({ ...recording, resources: content.resources.filter((resource) => resource.parentRecordingId === recording.id).flatMap((resource) => [
    { id: resource.id, title: resource.title, href: resource.href },
    ...(resource.kind === "LINK" && resource.fileHref ? [{ id: `${resource.id}-file`, title: resource.fileName || `${resource.title} file`, href: resource.fileHref }] : []),
  ]) }));
}

export async function saveStandaloneRecording(input: { id?: string; title: string; source: RecordingSource; url: string; bunnyVideoId: string; description: string; published: boolean; actor: string }) {
  const title = cleanTitle(input.title);
  const { url, bunnyVideoId } = await recordingSource(input);
  const description = input.description.trim();
  if (description.length > 255) throw new LmsContentError("The description is longer than 255 characters.");
  const existing = input.id ? await prisma.lmsResource.findFirst({ where: { id: input.id, ...standaloneWhere } }) : null;
  if (input.id && !existing) throw new LmsContentError("That recording no longer exists.");
  if (bunnyVideoId) await verifyBunnyVideo(bunnyVideoId);
  const data = { title, url, bunnyVideoId, originalFilename: description || null, visibility: input.published ? "PUBLISHED" as const : "HIDDEN" as const, publishedAt: input.published ? (existing?.publishedAt ?? new Date()) : null };
  if (existing) return prisma.lmsResource.update({ where: { id: existing.id }, data });
  return prisma.lmsResource.create({ data: { ...standaloneWhere, ...data, uploadedBy: input.actor.slice(0, 320) } });
}

/**
 * Whether this student may watch a published Bunny recording: the same paid
 * and active cohort rule as every other recording. A session-linked or
 * cohort-scoped one must also belong to the student's cohort.
 */
export async function resolveBunnyPlayback(userId: string, resourceId: string, now = new Date()) {
  const resource = await prisma.lmsResource.findFirst({
    where: { id: resourceId, kind: "LINK", contentType: EXTERNAL_RECORDING, visibility: "PUBLISHED", bunnyVideoId: { not: null } },
    select: { bunnyVideoId: true, cohortId: true, session: { select: { cohortId: true } } },
  });
  if (!resource?.bunnyVideoId) return { ok: false as const, reason: "not_found" as const };
  const access = await sirahStudentCohortAccess(userId, now);
  if (!access.allowed || !access.cohortId) return { ok: false as const, reason: "not_enrolled" as const };
  const cohort = resource.session?.cohortId ?? resource.cohortId;
  if (cohort && cohort !== access.cohortId) return { ok: false as const, reason: "not_enrolled" as const };
  return { ok: true as const, videoId: resource.bunnyVideoId };
}

/**
 * Whether this student may see a Bunny video's thumbnail: some PUBLISHED
 * recording uses that video and passes the same paid + active cohort rule as
 * playback (resolveBunnyPlayback).
 */
export async function studentMayViewBunnyVideo(userId: string, videoId: string, now = new Date()) {
  const resources = await prisma.lmsResource.findMany({
    where: { bunnyVideoId: videoId, kind: "LINK", contentType: EXTERNAL_RECORDING, visibility: "PUBLISHED" },
    select: { id: true },
    take: 20,
  });
  for (const resource of resources) if ((await resolveBunnyPlayback(userId, resource.id, now)).ok) return true;
  return false;
}

export async function deleteStandaloneRecording(id: string) {
  const result = await prisma.lmsResource.deleteMany({ where: { id, ...standaloneWhere } });
  if (!result.count) throw new LmsContentError("That recording no longer exists.");
}
