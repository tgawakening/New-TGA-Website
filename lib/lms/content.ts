import "server-only";
import { Prisma, type LmsAnnouncement, type LmsResource, type LmsVisibility } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DOCUMENT_URL_SECONDS, RECORDING_URL_SECONDS, type FileSigner } from "@/lib/sirah/spaces";
import { isAssignedHost, sirahStudentCohortAccess } from "./access";

/**
 * LMS Phase 5 content: resources (files and links) and announcements, per
 * cohort. Staff and hosts write; students read only what is PUBLISHED for
 * their own cohort, after the same paid + active + cohort rule the join route
 * uses (sirahStudentCohortAccess). An uploaded file reaches a student only as
 * a short-lived presigned GET from /api/sirah/lms/resources/[id]; its storage
 * key and the bucket are never sent to a browser.
 */

export const RESOURCE_TITLE_MAX = 191;
export const ANNOUNCEMENT_TITLE_MAX = 191;
export const ANNOUNCEMENT_BODY_MAX = 10_000;
export const RESOURCE_URL_MAX = 1024;

export class LmsContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LmsContentError";
  }
}

/** Read-only rollout check: false until the Phase 5 migration is deployed. Never creates tables. */
export async function lmsContentAvailable() {
  try {
    await Promise.all([
      prisma.lmsResource.findFirst({ select: { id: true } }),
      prisma.lmsAnnouncement.findFirst({ select: { id: true } }),
      prisma.lmsNotification.findFirst({ select: { id: true } }),
    ]);
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") return false;
    throw error;
  }
}

/* ---------- Validation ---------- */

export function cleanTitle(value: unknown, max = RESOURCE_TITLE_MAX) {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title) throw new LmsContentError("Enter a title.");
  if (title.length > max) throw new LmsContentError(`The title is longer than ${max} characters.`);
  return title;
}

/** Only https links reach a student's browser (no javascript:, data: or http:). */
export function cleanHttpsUrl(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new LmsContentError("Enter the link.");
  if (raw.length > RESOURCE_URL_MAX) throw new LmsContentError("That link is too long.");
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") throw new Error("not https");
    return url.toString();
  } catch {
    throw new LmsContentError("Enter a full https:// link.");
  }
}

function cleanBody(value: unknown) {
  const body = typeof value === "string" ? value.trim() : "";
  if (!body) throw new LmsContentError("Write the announcement.");
  if (body.length > ANNOUNCEMENT_BODY_MAX) throw new LmsContentError(`The announcement is longer than ${ANNOUNCEMENT_BODY_MAX} characters.`);
  return body;
}

/* ---------- Scope: a cohort, or one of its sessions ---------- */

export type ResourceScope = { cohortId: string; sessionId?: never; parentRecordingId?: never } | { sessionId: string; cohortId?: string; parentRecordingId?: never } | { parentRecordingId: string; cohortId: string; sessionId?: never };

async function checkScope(scope: ResourceScope) {
  if (scope.parentRecordingId) {
    const recording = await prisma.lmsResource.findFirst({ where: { id: scope.parentRecordingId, sessionId: null, cohortId: null, parentRecordingId: null, kind: "LINK", contentType: "video/x-external-recording" }, select: { id: true } });
    if (!recording) throw new LmsContentError("That recording no longer exists.");
    const cohort = await prisma.sirahCohort.findUnique({ where: { batchCode: scope.cohortId }, select: { batchCode: true } });
    if (!cohort) throw new LmsContentError("Choose a valid cohort for this recording resource.");
    return { cohortId: cohort.batchCode, sessionId: null, parentRecordingId: recording.id };
  }
  if (scope.sessionId) {
    const session = await prisma.lmsSession.findUnique({ where: { id: scope.sessionId }, select: { id: true, cohortId: true } });
    if (!session || (scope.cohortId && session.cohortId !== scope.cohortId)) throw new LmsContentError("That session is not part of the selected cohort.");
    return { cohortId: null, sessionId: session.id, parentRecordingId: null };
  }
  if (!scope.cohortId) throw new LmsContentError("Choose a cohort or a session.");
  const cohort = await prisma.sirahCohort.findUnique({ where: { batchCode: scope.cohortId }, select: { batchCode: true } });
  if (!cohort) throw new LmsContentError("That cohort does not exist.");
  return { cohortId: cohort.batchCode, sessionId: null, parentRecordingId: null };
}

/** The cohort a resource belongs to: its own, else its session's. */
export async function resourceCohortId(resource: Pick<LmsResource, "cohortId" | "sessionId">) {
  if (!resource.sessionId) return resource.cohortId;
  const session = await prisma.lmsSession.findUnique({ where: { id: resource.sessionId }, select: { cohortId: true } });
  if (!session || (resource.cohortId && resource.cohortId !== session.cohortId)) return null;
  return session.cohortId;
}

/** A host may manage the resources of the sessions they are the assigned host of. */
export async function hostMaySessionResources(identity: { id: string; email: string } | null, sessionId: string) {
  if (!identity) return false;
  const session = await prisma.lmsSession.findUnique({
    where: { id: sessionId },
    select: { zoomHost: { select: { email: true, active: true, userId: true } } },
  });
  return Boolean(session && isAssignedHost(identity, session.zoomHost));
}

/* ---------- Resources: writes ---------- */

export async function createLinkResource(input: { scope: ResourceScope; title: unknown; url: unknown; uploadedBy: string }) {
  const title = cleanTitle(input.title);
  const url = cleanHttpsUrl(input.url);
  const { cohortId, sessionId, parentRecordingId } = await checkScope(input.scope);
  return prisma.lmsResource.create({
    data: { cohortId, sessionId, parentRecordingId, title, kind: "LINK", url, storageKey: null, visibility: "HIDDEN", publishedAt: null, uploadedBy: input.uploadedBy.slice(0, 320) },
  });
}

/** Create a hidden resource with an optional private direct-upload attachment. */
export async function createResourceWithAttachment(input: { scope: ResourceScope; title: unknown; url: unknown; file: { key: string; filename: string; type: string; size: number } | null; uploadedBy: string }) {
  const title = cleanTitle(input.title);
  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  const url = rawUrl ? cleanHttpsUrl(rawUrl) : null;
  if (!url && !input.file) throw new LmsContentError("Enter a link or attach a file.");
  const { cohortId, sessionId, parentRecordingId } = await checkScope(input.scope);
  if (input.file && await prisma.lmsResource.findFirst({ where: { fileKey: input.file.key }, select: { id: true } })) throw new LmsContentError("That file is already attached.");
  return prisma.lmsResource.create({ data: {
    cohortId, sessionId, parentRecordingId, title, kind: url ? "LINK" : "FILE", url,
    fileKey: input.file?.key ?? null, fileName: input.file?.filename ?? null,
    fileSize: input.file ? BigInt(input.file.size) : null, fileContentType: input.file?.type ?? null,
    visibility: "HIDDEN", publishedAt: null, uploadedBy: input.uploadedBy.slice(0, 320),
  } });
}

/** Step two of an upload, after the server has read the stored object back. */
export async function createFileResource(input: {
  scope: ResourceScope;
  title: unknown;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
  originalFilename: string | null;
  uploadedBy: string;
}) {
  const title = cleanTitle(input.title);
  const { cohortId, sessionId, parentRecordingId } = await checkScope(input.scope);
  if (await prisma.lmsResource.findUnique({ where: { storageKey: input.storageKey }, select: { id: true } }))
    throw new LmsContentError("That file is already attached.");
  return prisma.lmsResource.create({
    data: {
      cohortId,
      sessionId,
      parentRecordingId,
      title,
      kind: "FILE",
      url: null,
      storageKey: input.storageKey,
      contentType: input.contentType,
      sizeBytes: BigInt(input.sizeBytes),
      originalFilename: input.originalFilename?.slice(0, 255) ?? null,
      visibility: "HIDDEN",
      publishedAt: null,
      uploadedBy: input.uploadedBy.slice(0, 320),
    },
  });
}

/** Assign an older recording resource whose original form did not save a cohort. */
export async function assignRecordingResourceCohort(id: string, cohortId: string) {
  const cohort = await prisma.sirahCohort.findUnique({ where: { batchCode: cohortId }, select: { batchCode: true } });
  const resource = await prisma.lmsResource.findUnique({ where: { id }, select: { parentRecordingId: true, cohortId: true, sessionId: true } });
  if (!cohort || !resource?.parentRecordingId || resource.cohortId || resource.sessionId) throw new LmsContentError("This resource is no longer unassigned.");
  const parent = await prisma.lmsResource.findFirst({ where: { id: resource.parentRecordingId, parentRecordingId: null, kind: "LINK", contentType: EXTERNAL_RECORDING_CONTENT_TYPE }, select: { cohortId: true, sessionId: true } });
  if (!parent) throw new LmsContentError("The recording no longer exists.");
  const parentCohort = await resourceCohortId(parent);
  if (parentCohort && parentCohort !== cohortId) throw new LmsContentError("The recording belongs to a different cohort.");
  const result = await prisma.lmsResource.updateMany({ where: { id, parentRecordingId: resource.parentRecordingId, cohortId: null, sessionId: null }, data: { cohortId } });
  if (result.count !== 1) throw new LmsContentError("This resource changed; reload and try again.");
}

/** Publish or hide. publishedAt keeps the first publication time. Returns
 * whether this call made it PUBLISHED (the caller then notifies; the
 * notification keys make a re-publish a no-op anyway). */
export async function setResourceVisibility(id: string, visibility: LmsVisibility, now = new Date()) {
  const resource = await prisma.lmsResource.findUnique({ where: { id } });
  if (!resource) throw new LmsContentError("That resource no longer exists.");
  const updated = await prisma.lmsResource.update({
    where: { id },
    data: { visibility, publishedAt: visibility === "PUBLISHED" ? (resource.publishedAt ?? now) : resource.publishedAt },
  });
  return { resource: updated, published: visibility === "PUBLISHED" && resource.visibility !== "PUBLISHED" };
}

/** Deletes the row; returns the storage key so the caller can remove the object (best effort). */
export const EXTERNAL_RECORDING_CONTENT_TYPE = "video/x-external-recording";

/** Recording links may be deleted only by the Super Admin. The conditional
 * delete also protects against a concurrent change to the resource type. */
export async function deleteResource(id: string, allowRecording = false) {
  const resource = await prisma.lmsResource.findUnique({ where: { id }, select: { storageKey: true, fileKey: true, contentType: true } });
  if (!resource) return null;
  if (!allowRecording && resource.contentType === EXTERNAL_RECORDING_CONTENT_TYPE)
    throw new LmsContentError("Only the super admin can delete a recording.");
  const result = await prisma.lmsResource.deleteMany({ where: { id, ...(allowRecording ? {} : { OR: [{ contentType: null }, { contentType: { not: EXTERNAL_RECORDING_CONTENT_TYPE } }] }) } });
  if (!result.count) throw new LmsContentError("That resource changed or can no longer be removed.");
  return { storageKey: resource.storageKey, fileKey: resource.fileKey };
}

export async function getResource(id: string) {
  return prisma.lmsResource.findUnique({ where: { id } });
}

/* ---------- Resources and announcements: reads ---------- */

const byNewest = <T extends { createdAt: Date }>(a: T, b: T) => b.createdAt.getTime() - a.createdAt.getTime();
const byPublishedNewest = <T extends { publishedAt: Date | null; createdAt: Date }>(a: T, b: T) =>
  (b.publishedAt ?? b.createdAt).getTime() - (a.publishedAt ?? a.createdAt).getTime();

export type AdminResourceRow = LmsResource & { sessionTitle: string | null; recordingTitle: string | null };

/** Staff view: every resource of the cohort and of its sessions, newest first. */
export async function adminCohortContent(cohortId: string) {
  const sessions = await prisma.lmsSession.findMany({ where: { cohortId }, select: { id: true, title: true, startsAt: true, status: true } });
  const sessionTitle = new Map(sessions.map((s) => [s.id, s.title]));
  const [resources, announcements, recordings] = await Promise.all([
    prisma.lmsResource.findMany({
      where: { OR: [{ cohortId }, { parentRecordingId: { not: null }, cohortId: null, sessionId: null }, ...(sessions.length ? [{ sessionId: { in: sessions.map((s) => s.id) } }] : [])] },
      orderBy: { createdAt: "desc" },
    }),
    prisma.lmsAnnouncement.findMany({ where: { cohortId }, orderBy: { createdAt: "desc" } }),
    prisma.lmsResource.findMany({ where: { sessionId: null, cohortId: null, parentRecordingId: null, kind: "LINK", contentType: "video/x-external-recording" }, select: { id: true, title: true } }),
  ]);
  return {
    recordings,
    sessions: [...sessions].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    resources: resources.sort(byNewest).map((r) => ({ ...r, sessionTitle: r.sessionId ? (sessionTitle.get(r.sessionId) ?? null) : null, recordingTitle: r.parentRecordingId ? (recordings.find((recording) => recording.id === r.parentRecordingId)?.title ?? "Removed recording") : null })),
    announcements: announcements.sort(byNewest),
  };
}

/** A session's resources (host and staff views), newest first. */
export async function sessionResources(sessionId: string) {
  const rows = await prisma.lmsResource.findMany({ where: { sessionId }, orderBy: { createdAt: "desc" } });
  return rows.sort(byNewest);
}

/** What a student sees: nothing unless enrolled; then their cohort's PUBLISHED
 * resources (cohort-wide and per session) and published announcements. A
 * row is never returned with its storage key. */
export type StudentResource = {
  id: string;
  title: string;
  kind: "FILE" | "LINK";
  href: string;
  fileHref?: string | null;
  fileName?: string | null;
  parentRecordingId?: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  publishedAt: Date | null;
  contentType: string | null;
  sizeBytes: number | null;
};
export type StudentAnnouncement = Pick<LmsAnnouncement, "id" | "title" | "body" | "publishedAt">;

export const resourceFilePath = (id: string) => `/api/sirah/lms/resources/${encodeURIComponent(id)}`;

export async function studentContent(userId: string, now = new Date()) {
  const access = await sirahStudentCohortAccess(userId, now);
  if (!access.allowed || !access.cohortId) return { allowed: false as const, resources: [] as StudentResource[], announcements: [] as StudentAnnouncement[] };
  const cohortId = access.cohortId;
  const sessions = await prisma.lmsSession.findMany({ where: { cohortId }, select: { id: true, title: true } });
  const sessionTitle = new Map(sessions.map((s) => [s.id, s.title]));
  const recordings = await prisma.lmsResource.findMany({
    where: { parentRecordingId: null, kind: "LINK", contentType: EXTERNAL_RECORDING_CONTENT_TYPE, visibility: "PUBLISHED",
      OR: [{ cohortId }, { cohortId: null, sessionId: null }, ...(sessions.length ? [{ sessionId: { in: sessions.map((s) => s.id) } }] : [])] },
    select: { id: true, title: true, cohortId: true, sessionId: true },
  });
  const parents = new Map(recordings.map((recording) => [recording.id, recording]));
  const [resources, announcements] = await Promise.all([
    prisma.lmsResource.findMany({
      where: { visibility: "PUBLISHED", OR: [{ cohortId },
        ...(sessions.length ? [{ sessionId: { in: sessions.map((s) => s.id) } }] : []),
        ...(recordings.length ? [{ parentRecordingId: { in: recordings.map((r) => r.id) } }] : [])] },
    }),
    prisma.lmsAnnouncement.findMany({ where: { cohortId, publishedAt: { not: null } } }),
  ]);
  const scopeFor = (item: { cohortId: string | null; sessionId: string | null }) => {
    if (!item.sessionId) return item.cohortId;
    const belongs = sessions.some((session) => session.id === item.sessionId);
    return belongs && (!item.cohortId || item.cohortId === cohortId) ? cohortId : null;
  };
  return {
    allowed: true as const,
    resources: resources
      .filter((r) => {
        if (r.visibility !== "PUBLISHED") return false;
        if (!r.parentRecordingId) return scopeFor(r) === cohortId;
        const parent = parents.get(r.parentRecordingId);
        if (!parent) return false;
        const ownScope = scopeFor(r), parentScope = scopeFor(parent);
        if ((r.sessionId && !ownScope) || (parent.sessionId && !parentScope)) return false;
        return (ownScope === cohortId || (!ownScope && parentScope === cohortId)) && (!parentScope || parentScope === cohortId);
      })
      .sort(byPublishedNewest)
      .map(
        (r): StudentResource => ({
          id: r.id,
          title: r.title,
          kind: r.kind,
          // A link is shown as itself (https only, checked on save); a file
          // only ever as the enrolment-checked route.
          href: r.kind === "LINK" ? (r.url ?? "") : resourceFilePath(r.id),
          fileHref: (r.fileKey || (r.kind === "FILE" && r.storageKey)) ? resourceFilePath(r.id) : null,
          fileName: r.fileName ?? r.originalFilename,
          parentRecordingId: r.parentRecordingId,
          sessionId: r.sessionId,
          sessionTitle: r.sessionId ? (sessionTitle.get(r.sessionId) ?? null) : null,
          publishedAt: r.publishedAt,
          contentType: r.fileContentType ?? (r.kind === "FILE" ? r.contentType : null),
          sizeBytes: r.fileSize != null ? Number(r.fileSize) : r.kind === "FILE" && r.sizeBytes !== null ? Number(r.sizeBytes) : null,
        }),
      )
      .filter((r) => r.href),
    announcements: announcements
      .filter((a) => a.publishedAt && a.publishedAt <= now)
      .sort(byPublishedNewest)
      .map(({ id, title, body, publishedAt }) => ({ id, title, body, publishedAt })),
  };
}

/* ---------- Student file access ---------- */

export type ResourceFileAccess =
  | { kind: "login" }
  | { kind: "denied" }
  | { kind: "missing" }
  | { kind: "redirect"; url: string; expiresIn: number };

const isMedia = (contentType: string | null) => Boolean(contentType && /^(audio|video)\//.test(contentType));

/** Signed-in, paid + active, in the resource's cohort, and the resource is a
 * PUBLISHED file -> a short-lived presigned GET. Anything else never causes a
 * signature, and a missing or hidden resource looks the same as one in
 * another cohort. */
export async function resolveResourceFile(resourceId: string, userId: string | null, sign: FileSigner, now = new Date(), signAttachment: FileSigner = sign): Promise<ResourceFileAccess> {
  if (!userId) return { kind: "login" };
  const access = await sirahStudentCohortAccess(userId, now);
  if (!access.allowed || !access.cohortId) return { kind: "denied" };
  const resource = await prisma.lmsResource.findUnique({ where: { id: resourceId } });
  if (!resource || resource.visibility !== "PUBLISHED" || !(resource.fileKey || (resource.kind === "FILE" && resource.storageKey))) return { kind: "missing" };
  if (resource.parentRecordingId) {
    const recording = await prisma.lmsResource.findFirst({ where: { id: resource.parentRecordingId, parentRecordingId: null, kind: "LINK", contentType: EXTERNAL_RECORDING_CONTENT_TYPE, visibility: "PUBLISHED" }, select: { cohortId: true, sessionId: true } });
    if (!recording) return { kind: "missing" };
    const ownCohort = await resourceCohortId(resource);
    const parentCohort = await resourceCohortId(recording);
    if ((resource.sessionId && !ownCohort) || (recording.sessionId && !parentCohort) || (ownCohort ?? parentCohort) !== access.cohortId || (parentCohort && parentCohort !== access.cohortId)) return { kind: "missing" };
  } else if ((await resourceCohortId(resource)) !== access.cohortId) return { kind: "missing" };
  const expiresIn = isMedia(resource.contentType) && !resource.fileKey ? RECORDING_URL_SECONDS : DOCUMENT_URL_SECONDS;
  const url = resource.fileKey
    ? await signAttachment({ key: resource.fileKey, contentType: resource.fileContentType, filename: resource.fileName, expiresIn })
    : await sign({ key: resource.storageKey!, contentType: resource.contentType, filename: resource.originalFilename, expiresIn });
  return { kind: "redirect", url, expiresIn };
}

/* ---------- Announcements: writes ---------- */

export async function createAnnouncement(input: { cohortId: string; title: unknown; body: unknown; publish: boolean; createdBy: string; now?: Date }) {
  const title = cleanTitle(input.title, ANNOUNCEMENT_TITLE_MAX);
  const body = cleanBody(input.body);
  const cohort = await prisma.sirahCohort.findUnique({ where: { batchCode: input.cohortId }, select: { batchCode: true } });
  if (!cohort) throw new LmsContentError("That cohort does not exist.");
  return prisma.lmsAnnouncement.create({
    data: { cohortId: cohort.batchCode, title, body, publishedAt: input.publish ? (input.now ?? new Date()) : null, createdBy: input.createdBy.slice(0, 320) },
  });
}

export async function updateAnnouncement(id: string, input: { title: unknown; body: unknown }) {
  const title = cleanTitle(input.title, ANNOUNCEMENT_TITLE_MAX);
  const body = cleanBody(input.body);
  const result = await prisma.lmsAnnouncement.updateMany({ where: { id }, data: { title, body } });
  if (!result.count) throw new LmsContentError("That announcement no longer exists.");
  return prisma.lmsAnnouncement.findUniqueOrThrow({ where: { id } });
}

/** Publish (keeps the first publication time) or take back to draft. */
export async function setAnnouncementPublished(id: string, publish: boolean, now = new Date()) {
  const announcement = await prisma.lmsAnnouncement.findUnique({ where: { id } });
  if (!announcement) throw new LmsContentError("That announcement no longer exists.");
  const updated = await prisma.lmsAnnouncement.update({
    where: { id },
    data: { publishedAt: publish ? (announcement.publishedAt ?? now) : null },
  });
  return { announcement: updated, published: publish && !announcement.publishedAt };
}

export async function deleteAnnouncement(id: string) {
  await prisma.lmsAnnouncement.deleteMany({ where: { id } });
}
