import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canViewFile } from "@/lib/files/access";
import type { StudentResource } from "@/lib/lms/content";

/* Resources attached to a task (LmsTask.resourceIds, a JSON array of
 * LmsResource ids added in Phase 3; no new schema). Staff choose them on the
 * admin task form. Students see only attached resources they could already
 * open in their cohort (lib/classwork/student-task, studentContent). Reviewers
 * see only attached resources the existing file rule (canViewFile) lets them
 * open, so nothing here widens who may view a file. */

export const MAX_TASK_RESOURCES = 10;
const ID = /^[A-Za-z0-9_-]{1,191}$/;

/** Resources a task can point to: files and links, never recordings. */
const PICKABLE = {
  parentRecordingId: null,
  bunnyVideoId: null,
  // SQL NOT (a = b) is NULL for a NULL column, so keep NULL content types explicitly.
  OR: [{ contentType: null }, { contentType: { not: "video/x-external-recording" } }],
} satisfies Prisma.LmsResourceWhereInput;

export function taskResourceIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && ID.test(v)).slice(0, MAX_TASK_RESOURCES) : [];
}

export type PickableResource = { id: string; title: string; kind: "FILE" | "LINK"; where: string; published: boolean };

export async function pickableResources(): Promise<PickableResource[]> {
  const rows = await prisma.lmsResource.findMany({
    where: PICKABLE,
    select: { id: true, title: true, kind: true, cohortId: true, publishedAt: true, visibility: true, session: { select: { title: true, cohortId: true } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    kind: r.kind,
    where: r.session ? `${r.session.title} · ${r.session.cohortId}` : r.cohortId ? `Whole class · ${r.cohortId}` : "All classes",
    published: Boolean(r.publishedAt) && r.visibility !== "HIDDEN",
  }));
}

/** The resource ids chosen on the admin form, checked against real, pickable rows. */
export async function parseTaskResources(form: FormData): Promise<string[]> {
  const chosen = [...new Set(form.getAll("resourceIds").filter((v): v is string => typeof v === "string" && ID.test(v)))];
  if (chosen.length > MAX_TASK_RESOURCES) throw new Error(`Attach up to ${MAX_TASK_RESOURCES} resources.`);
  if (!chosen.length) return [];
  const found = await prisma.lmsResource.findMany({ where: { id: { in: chosen }, ...PICKABLE }, select: { id: true } });
  if (found.length !== chosen.length) throw new Error("One of the chosen resources no longer exists.");
  // Keep the order staff chose.
  return chosen;
}

/** Attached resources for a task's reviewer (call after canReviewTask). Each
 * file passes canViewFile for the signed-in reviewer before it is listed. */
export async function reviewerTaskResources(taskId: string): Promise<StudentResource[]> {
  const task = await prisma.lmsTask.findUnique({ where: { id: taskId }, select: { resourceIds: true } });
  const ids = taskResourceIds(task?.resourceIds);
  if (!ids.length) return [];
  const rows = await prisma.lmsResource.findMany({
    where: { id: { in: ids }, ...PICKABLE },
    select: { id: true, title: true, kind: true, url: true, sessionId: true, publishedAt: true, contentType: true, sizeBytes: true, fileName: true, fileSize: true, fileContentType: true, originalFilename: true, fileKey: true, storageKey: true, session: { select: { title: true } } },
  });
  const out: StudentResource[] = [];
  for (const id of ids) {
    const r = rows.find((row) => row.id === id);
    if (!r) continue;
    const hasFile = Boolean(r.fileKey || (r.kind === "FILE" && r.storageKey));
    if (hasFile) {
      if (!(await canViewFile(r.id)).ok) continue;
    } else if (r.kind !== "LINK" || !r.url || !/^https:\/\//i.test(r.url)) continue;
    out.push({
      id: r.id,
      title: r.title,
      kind: hasFile ? "FILE" : "LINK",
      href: hasFile ? "#" : r.url!,
      fileHref: null,
      fileName: r.fileName ?? r.originalFilename ?? null,
      sessionId: r.sessionId,
      sessionTitle: r.session?.title ?? null,
      publishedAt: r.publishedAt,
      contentType: r.fileContentType ?? r.contentType,
      sizeBytes: r.fileSize != null ? Number(r.fileSize) : r.sizeBytes != null ? Number(r.sizeBytes) : null,
    });
  }
  return out;
}
