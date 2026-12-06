"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction, type AdminActionEntry } from "@/lib/audit/admin-log";
import type { StaffActor } from "@/lib/auth/admin-actor";
import {
  assignRecordingResourceCohort,
  createAnnouncement,
  createResourceWithAttachment,
  deleteAnnouncement,
  deleteResource,
  LmsContentError,
  setAnnouncementPublished,
  setResourceVisibility,
  updateAnnouncement,
  type ResourceScope,
} from "@/lib/lms/content";
import { notifyAnnouncement, notifyResource } from "@/lib/lms/notifications";
import { notifyLater } from "@/lib/lms/notify-later";
import { removeStoredObject, resourceUploadTicket, type UploadTicket } from "@/lib/lms/resource-upload";
import { enqueuePreview, removedBucket, removePreviewObjects, retryPreview } from "@/lib/files/preview-pipeline";
import { setDownloadsAllowed } from "@/lib/files/settings";

import { verifyDirectUpload, deletePrivateAttachment } from "@/lib/sirah/direct-upload";
import { resourceUploadOwner } from "@/lib/sirah/direct-upload-auth";
import { SirahError } from "@/services/sirah-registration.service";

const PAGE = "/admin/sirah/classroom/content";

/** Creation is available to workspace staff; editing existing items is
 * restricted to the existing Manager and Super Admin roles. */
async function requireCreator() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  // Recorded on the content as the actor's email (unchanged format).
  const actor = access.actor.email || (access.role === "SUPER_ADMIN" ? "Super Admin" : "Team member");
  return { actor, role: access.role, staff: access.actor, superAdmin: access.superAdmin };
}

/** Activity log row for a classroom content change (after it succeeded). */
const logContent = (staff: StaffActor, entry: AdminActionEntry) => recordAdminAction(staff, entry);
async function requireEditor() {
  const access = await requireCreator();
  if (access.role === "COMMUNITY_LEAD") redirect("/admin/sirah/overview");
  return access;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const safe = (value: string) => (/^[A-Za-z0-9_-]{1,191}$/.test(value) ? value : "");

function back(params: { notice?: string; error?: string; cohort?: string; anchor?: string }): never {
  const query = new URLSearchParams();
  if (params.cohort && safe(params.cohort)) query.set("cohort", params.cohort);
  if (params.notice) query.set("notice", params.notice);
  if (params.error) query.set("error", params.error);
  const anchor = params.anchor && safe(params.anchor) ? `#${params.anchor}` : "";
  redirect(`${PAGE}?${query.toString()}${anchor}`);
}

function done(notice: string, cohort: string, anchor?: string): never {
  revalidatePath(PAGE);
  revalidatePath("/seerah/classroom");
  back({ notice, cohort, anchor });
}

function describe(error: unknown) {
  if (error instanceof LmsContentError || error instanceof SirahError) return error.message;
  console.error("[lms-content] action failed", error instanceof Error ? error.name : "error");
  return "That could not be saved. Please try again.";
}

/* ---------- Resources ---------- */

/** Step one of an upload, called from the browser: answers instead of redirecting. */
export async function requestResourceUpload(input: { kind: string; filename: string; contentType: string; size: number }): Promise<UploadTicket> {
  const access = await getSirahWorkspaceAccess();
  if (!access) return { ok: false, error: "Workspace access is required to upload." };
  return resourceUploadTicket(input);
}

/** "cohort" = the whole cohort; otherwise a session id of that cohort. */
function scopeFrom(form: FormData, cohort: string): ResourceScope {
  const target = text(form, "target");
  if (target.startsWith("recording:")) return { parentRecordingId: safe(target.slice("recording:".length)) || "-", cohortId: cohort };
  return target && target !== "cohort" ? { sessionId: safe(target) || "-", cohortId: cohort } : { cohortId: cohort };
}

export async function addResource(form: FormData) {
  const { actor, staff } = await requireCreator();
  const cohort = text(form, "cohortId");
  const scope = scopeFrom(form, cohort);
  let error = "";
  let createdId = "";
  try {
    const token = text(form, "uploadToken");
    const file = token ? await verifyDirectUpload(token, "resource", cohort, await resourceUploadOwner()) : null;
    const created = await createResourceWithAttachment({ scope, title: text(form, "title"), url: text(form, "url"), file, uploadedBy: actor });
    // In-app preview: PENDING now, converted after the response.
    createdId = created.id;
    if (created.fileKey) await enqueuePreview(created.id);
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: "new-resource" });
  await logContent(staff, { action: "RESOURCE_ADDED", targetType: "lms_resource", targetId: createdId, details: { cohort } });
  done("Resource added. It stays hidden from students until you publish it.", cohort, "resources");
}

export async function assignResourceCohort(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = text(form, "id");
  let error = "";
  try { await assignRecordingResourceCohort(id, cohort); }
  catch (failure) { error = describe(failure); }
  if (error) back({ error, cohort, anchor: "resources" });
  await logContent(staff, { action: "RESOURCE_COHORT_ASSIGNED", targetType: "lms_resource", targetId: id, details: { cohort } });
  done("Resource assigned to this cohort.", cohort, `resource-${id}`);
}

export async function changeResourceVisibility(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = text(form, "id");
  const publish = text(form, "visibility") === "PUBLISHED";
  let error = "";
  try {
    const { published } = await setResourceVisibility(id, publish ? "PUBLISHED" : "HIDDEN");
    if (published) notifyLater(() => notifyResource(id));
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: "resources" });
  await logContent(staff, { action: publish ? "RESOURCE_PUBLISHED" : "RESOURCE_HIDDEN", targetType: "lms_resource", targetId: id });
  done(publish ? "Published. Enrolled students in this cohort can now see it." : "Hidden from students.", cohort, `resource-${id}`);
}

export async function removeResource(form: FormData) {
  const access = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = text(form, "id");
  // Deleting a recording is a hard delete: env Super Admin only.
  const removed = await deleteResource(id, access.superAdmin);
  // The row is gone, so no student can reach the file; the object goes too.
  await removeStoredObject(removed?.storageKey);
  if (removed?.fileKey) await deletePrivateAttachment(removed.fileKey).catch(() => {});
  await removePreviewObjects(id, removedBucket(removed));
  await logContent(access.staff, { action: "RESOURCE_REMOVED", targetType: "lms_resource", targetId: id, details: { cohort } });
  done("Resource removed.", cohort, "resources");
}

/** Staff "retry preview" for a FAILED preview (Manager and Super Admin). */
export async function retryResourcePreview(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = safe(text(form, "id"));
  const queued = id ? await retryPreview(id) : false;
  if (!queued) back({ error: "That preview could not be retried.", cohort, anchor: `resource-${id}` });
  await logContent(staff, { action: "RESOURCE_PREVIEW_RETRIED", targetType: "lms_resource", targetId: id });
  done("Preview queued. It will be ready in a minute or two.", cohort, `resource-${id}`);
}

/** Whether students get a download button for this resource's file. */
export async function changeResourceDownloads(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = safe(text(form, "id"));
  const allow = text(form, "allow") === "1";
  if (!id || !(await setDownloadsAllowed(id, allow))) back({ error: "That resource no longer exists.", cohort, anchor: "resources" });
  await logContent(staff, { action: allow ? "RESOURCE_DOWNLOADS_ALLOWED" : "RESOURCE_DOWNLOADS_BLOCKED", targetType: "lms_resource", targetId: id });
  done(allow ? "Students can download this file." : "Students can view this file but not download it.", cohort, `resource-${id}`);
}

/* ---------- Announcements ---------- */

export async function saveAnnouncement(form: FormData) {
  const id = text(form, "id");
  const { actor, staff } = id ? await requireEditor() : await requireCreator();
  const cohort = text(form, "cohortId");
  let error = "";
  let createdId = "";
  let publishNow = false;
  try {
    if (id) await updateAnnouncement(id, { title: text(form, "title"), body: text(form, "body") });
    else {
      publishNow = form.get("publish") === "on";
      createdId = (await createAnnouncement({ cohortId: cohort, title: text(form, "title"), body: text(form, "body"), publish: publishNow, createdBy: actor })).id;
    }
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: id ? `announcement-${id}` : "new-announcement" });
  if (createdId && publishNow) notifyLater(() => notifyAnnouncement(createdId));
  await logContent(staff, { action: id ? "ANNOUNCEMENT_EDITED" : publishNow ? "ANNOUNCEMENT_PUBLISHED" : "ANNOUNCEMENT_DRAFTED", targetType: "lms_announcement", targetId: id || createdId, details: { cohort } });
  done(
    id ? "Announcement saved." : publishNow ? "Announcement published to the cohort." : "Draft saved. Publish it when it is ready.",
    cohort,
    id ? `announcement-${id}` : "announcements",
  );
}

export async function changeAnnouncementPublished(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = text(form, "id");
  const publish = text(form, "publish") === "1";
  let error = "";
  try {
    const { published } = await setAnnouncementPublished(id, publish);
    if (published) notifyLater(() => notifyAnnouncement(id));
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: `announcement-${id}` });
  await logContent(staff, { action: publish ? "ANNOUNCEMENT_PUBLISHED" : "ANNOUNCEMENT_UNPUBLISHED", targetType: "lms_announcement", targetId: id });
  done(publish ? "Announcement published to the cohort." : "Announcement moved back to drafts.", cohort, `announcement-${id}`);
}

export async function removeAnnouncement(form: FormData) {
  const { staff } = await requireEditor();
  const cohort = text(form, "cohortId");
  const id = text(form, "id");
  await deleteAnnouncement(id);
  await logContent(staff, { action: "ANNOUNCEMENT_REMOVED", targetType: "lms_announcement", targetId: id, details: { cohort } });
  done("Announcement removed.", cohort, "announcements");
}
