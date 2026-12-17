"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { LmsContentError } from "@/lib/lms/content";
import { addExternalRecording, bunnyVideoForAdminPreview, deleteStandaloneRecording, saveStandaloneRecording, setExternalRecordingVisibility, updateExternalRecording, type RecordingSource } from "@/lib/lms/external-recordings";
import { BunnyConfigError, createBunnyUpload, signedBunnyEmbed, type BunnyUploadTicket } from "@/lib/lms/bunny";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { LmsFieldCryptoError } from "@/lib/lms/field-crypto";
import { cancelSession, createSession, LmsSessionError, updateSession } from "@/lib/lms/sessions";
import { notifySessionScheduled, notifySessionTimeChanged } from "@/lib/lms/notifications";
import { notifyLater } from "@/lib/lms/notify-later";
import { prisma } from "@/lib/prisma";
import { recordTeacherAdvance, setCohortRevenueHost, setHostSharePercent, TeacherRevenueError } from "@/services/teacher-advances.service";
import { RecordingActionError, retryRecordingAsset, setRecordingVisibility } from "@/lib/lms/recordings";
import { zonedLocalToUtc } from "@/lib/sirah/classroom";
import { ZoomApiError } from "@/lib/zoom/client";
import { ZoomConfigError } from "@/lib/zoom/env";

const PAGE = "/admin/sirah/classroom/live";

/** Server actions are public POST endpoints: every one re-checks the role.
 * Super Admin and Manager may manage sessions; all workspace roles may create them. */
async function requireSessionEditor() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (!(access.role === "SUPER_ADMIN" || access.role === "MANAGER")) redirect("/admin/sirah");
  return access;
}

async function requireSessionCreator() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  return access;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** Query-string values come back from the form: keep them to id-safe characters. */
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
  revalidatePath("/seerah/classroom/schedule");
  revalidatePath("/seerah/classroom/teaching");
  back({ notice, cohort, anchor });
}

/** A message safe to show staff. Config errors name variables, never values. */
function describe(error: unknown): string {
  if (error instanceof LmsSessionError) return error.message;
  if (error instanceof ZoomConfigError) return `Zoom is not configured on this server: missing ${error.missing.join(", ")}.`;
  if (error instanceof LmsFieldCryptoError) return error.message;
  if (error instanceof ZoomApiError) return error.message;
  console.error("[lms-admin] session action failed", error instanceof Error ? error.name : "error");
  return "The session could not be saved. Please try again.";
}

function readSchedule(form: FormData): { startsAt: Date; durationMin: number } | string {
  const startsAt = zonedLocalToUtc(text(form, "startsLocal"), text(form, "timeZone"));
  if (!startsAt) return "Enter a valid date and time.";
  const durationMin = Number(text(form, "durationMin"));
  if (!Number.isInteger(durationMin) || durationMin <= 0) return "Enter the duration in whole minutes.";
  return { startsAt, durationMin };
}

export async function createLiveSession(form: FormData) {
  const access = await requireSessionCreator();
  const cohort = text(form, "cohortId");
  const schedule = readSchedule(form);
  if (typeof schedule === "string") back({ error: schedule, cohort, anchor: "new-session" });

  let error = "";
  let id = "";
  try {
    id = (await createSession({ cohortId: cohort, title: text(form, "title"), hostId: text(form, "hostId"), ...schedule })).id;
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: "new-session" });
  if (form.get("notifyStudents") === "on") notifyLater(() => notifySessionScheduled(id));
  await recordAdminAction(access.actor, { action: "LIVE_SESSION_CREATED", targetType: "lms_session", targetId: id, details: { cohort, title: text(form, "title") } });
  done("Session scheduled. The Zoom meeting was created.", cohort, `live-${id}`);
}

export async function updateLiveSession(form: FormData) {
  const access = await requireSessionEditor();
  const id = text(form, "id");
  const cohort = text(form, "cohortId");
  const schedule = readSchedule(form);
  if (typeof schedule === "string") back({ error: schedule, cohort, anchor: `live-${id}` });

  let error = "";
  const before = await prisma.lmsSession.findUnique({ where: { id }, select: { startsAt: true } });
  try {
    await updateSession(id, { title: text(form, "title"), ...schedule });
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: `live-${id}` });
  // Only a moved start notifies; a title or duration edit does not.
  if (before && before.startsAt.getTime() !== schedule.startsAt.getTime()) notifyLater(() => notifySessionTimeChanged(id, before.startsAt));
  await recordAdminAction(access.actor, { action: "LIVE_SESSION_UPDATED", targetType: "lms_session", targetId: id, details: { startsAt: schedule.startsAt.toISOString(), durationMin: schedule.durationMin } });
  done("Session saved. The Zoom meeting was updated.", cohort, `live-${id}`);
}

export async function cancelLiveSession(form: FormData) {
  const access = await requireSessionEditor();
  // Cancelling keeps the session (status CANCELLED) and removes its Zoom
  // meeting: full admins (Super Admin or Admin), not Managers.
  if (access.role !== "SUPER_ADMIN") redirect("/admin/sirah/overview");
  const id = text(form, "id");
  const cohort = text(form, "cohortId");
  let error = "";
  try {
    await cancelSession(id);
  } catch (failure) {
    error = describe(failure);
  }
  if (error) back({ error, cohort, anchor: `live-${id}` });
  await recordAdminAction(access.actor, { action: "LIVE_SESSION_CANCELLED", targetType: "lms_session", targetId: id });
  done("Session cancelled. The Zoom meeting was deleted.", cohort, `live-${id}`);
}

/** Recordings (Phase 4): a failed file goes back to the copy queue. */
export async function retryRecordingFile(form: FormData) {
  const access = await requireSessionEditor();
  const sessionId = text(form, "sessionId");
  const cohort = text(form, "cohortId");
  let error = "";
  try {
    await retryRecordingAsset(text(form, "assetId"));
  } catch (failure) {
    error = failure instanceof RecordingActionError ? failure.message : describe(failure);
  }
  if (error) back({ error, cohort, anchor: `live-${sessionId}` });
  await recordAdminAction(access.actor, { action: "RECORDING_COPY_RETRIED", targetType: "recording_asset", targetId: text(form, "assetId"), details: { sessionId } });
  done("Queued again. The next copy run picks it up.", cohort, `live-${sessionId}`);
}

/** Recordings (Phase 4): publish to enrolled students, or hide again. */
export async function setRecordingPublished(form: FormData) {
  const access = await requireSessionEditor();
  const sessionId = text(form, "sessionId");
  const cohort = text(form, "cohortId");
  const publish = text(form, "publish") === "1";
  let error = "";
  try {
    await setRecordingVisibility(text(form, "recordingId"), publish);
  } catch (failure) {
    error = failure instanceof RecordingActionError ? failure.message : describe(failure);
  }
  if (error) back({ error, cohort, anchor: `live-${sessionId}` });
  await recordAdminAction(access.actor, { action: publish ? "RECORDING_PUBLISHED" : "RECORDING_HIDDEN", targetType: "lms_recording", targetId: text(form, "recordingId"), details: { sessionId } });
  done(publish ? "Recording published to enrolled students." : "Recording hidden from students.", cohort, `live-${sessionId}`);
}

/** Session-linked external recordings use the existing resource visibility. */
export async function saveExternalRecording(form: FormData) {
  const access = await requireSessionEditor();
  const cohort = text(form, "cohortId");
  const sessionId = text(form, "sessionId");
  const actor = access.actor.email || (access.role === "SUPER_ADMIN" ? "Super Admin" : "Manager");
  try {
    await addExternalRecording({ sessionId, title: text(form, "title"), source: sourceOf(form), url: text(form, "url"), bunnyVideoId: text(form, "bunnyVideoId"), published: form.get("publish") === "on", actor });
  } catch (failure) {
    back({ error: failure instanceof LmsContentError ? failure.message : describe(failure), cohort, anchor: `live-${sessionId}` });
  }
  await recordAdminAction(access.actor, { action: "EXTERNAL_RECORDING_ADDED", targetType: "lms_session", targetId: sessionId, details: { title: text(form, "title"), source: sourceOf(form) } });
  done("External recording saved.", cohort, `live-${sessionId}`);
}

/** Change a session-linked recording's title or source (e.g. public link -> protected Bunny). */
export async function updateExternalRecordingAction(form: FormData) {
  const access = await requireSessionEditor();
  const cohort = text(form, "cohortId");
  const sessionId = text(form, "sessionId");
  try {
    await updateExternalRecording({ id: text(form, "resourceId"), sessionId, title: text(form, "title"), source: sourceOf(form), url: text(form, "url"), bunnyVideoId: text(form, "bunnyVideoId") });
  } catch (failure) {
    back({ error: failure instanceof LmsContentError ? failure.message : describe(failure), cohort, anchor: `live-${sessionId}` });
  }
  await recordAdminAction(access.actor, { action: "EXTERNAL_RECORDING_UPDATED", targetType: "lms_resource", targetId: text(form, "resourceId"), details: { sessionId, source: sourceOf(form) } });
  done("External recording updated.", cohort, `live-${sessionId}`);
}

/** Missing or unknown source means a public link; the form always sends one. */
const sourceOf = (form: FormData): RecordingSource => (text(form, "source") === "bunny" ? "bunny" : "link");

/**
 * Direct upload, step 1: create the video in Bunny and return a TUS
 * authorization signed for that one video. The browser then uploads the file
 * straight to Bunny; the API key stays on the server.
 */
export async function startBunnyUpload(title: string): Promise<{ ok: true; ticket: BunnyUploadTicket } | { ok: false; error: string }> {
  await requireSessionEditor();
  try {
    return { ok: true, ticket: await createBunnyUpload(typeof title === "string" ? title.trim() : "") };
  } catch (failure) {
    return { ok: false, error: failure instanceof LmsContentError ? failure.message : "Could not start the upload. Please try again." };
  }
}

/** Admin preview: a server-signed embed for any stored Bunny recording, hidden or published. */
export async function adminBunnyPreview(resourceId: string): Promise<{ ok: true; src: string } | { ok: false; error: string }> {
  await requireSessionEditor();
  const videoId = typeof resourceId === "string" ? await bunnyVideoForAdminPreview(resourceId) : null;
  if (!videoId) return { ok: false, error: "That recording has no Bunny video." };
  try {
    return { ok: true, src: signedBunnyEmbed(videoId).src };
  } catch (failure) {
    return { ok: false, error: failure instanceof BunnyConfigError ? "Bunny Stream is not configured on this server." : "Preview is unavailable right now." };
  }
}

export async function changeExternalRecordingVisibility(form: FormData) {
  const access = await requireSessionEditor();
  const cohort = text(form, "cohortId");
  const sessionId = text(form, "sessionId");
  const publish = text(form, "publish") === "1";
  try {
    await setExternalRecordingVisibility(text(form, "resourceId"), sessionId, publish);
  } catch (failure) {
    back({ error: failure instanceof LmsContentError ? failure.message : describe(failure), cohort, anchor: `live-${sessionId}` });
  }
  await recordAdminAction(access.actor, { action: publish ? "EXTERNAL_RECORDING_PUBLISHED" : "EXTERNAL_RECORDING_HIDDEN", targetType: "lms_resource", targetId: text(form, "resourceId"), details: { sessionId } });
  done(publish ? "External recording published." : "External recording hidden.", cohort, `live-${sessionId}`);
}

export async function saveStandaloneRecordingAction(form: FormData) {
  const access = await requireSessionEditor();
  const cohort = text(form, "cohortId");
  const actor = access.actor.email || (access.role === "SUPER_ADMIN" ? "Super Admin" : "Manager");
  try {
    await saveStandaloneRecording({ id: text(form, "id") || undefined, title: text(form, "title"), source: sourceOf(form), url: text(form, "url"), bunnyVideoId: text(form, "bunnyVideoId"), description: text(form, "description"), published: form.get("publish") === "on", actor });
  } catch (failure) {
    back({ error: failure instanceof LmsContentError ? failure.message : describe(failure), cohort, anchor: "manual-recordings" });
  }
  await recordAdminAction(access.actor, { action: text(form, "id") ? "STANDALONE_RECORDING_UPDATED" : "STANDALONE_RECORDING_ADDED", targetType: "lms_resource", targetId: text(form, "id") || "-", details: { title: text(form, "title"), source: sourceOf(form) } });
  done("Recording saved.", cohort, "manual-recordings");
}

export async function deleteStandaloneRecordingAction(form: FormData) {
  const access = await requireSessionEditor();
  // A hard delete: env Super Admin only (an Admin can edit or hide it).
  if (!access.superAdmin) redirect("/admin/sirah/overview");
  const cohort = text(form, "cohortId");
  try {
    await deleteStandaloneRecording(text(form, "id"));
  } catch (failure) {
    back({ error: failure instanceof LmsContentError ? failure.message : describe(failure), cohort, anchor: "manual-recordings" });
  }
  await recordAdminAction(access.actor, { action: "STANDALONE_RECORDING_DELETED", targetType: "lms_resource", targetId: text(form, "id") });
  done("Recording deleted.", cohort, "manual-recordings");
}

/** Delete one session and its dependent database rows through existing cascades.
 * A hard delete: env Super Admin only (an Admin can cancel it instead). */
export async function deleteLiveSession(form: FormData) {
  const access = await requireSessionEditor();
  if (!access.superAdmin) redirect("/admin/sirah");
  const id = safe(text(form, "id"));
  const cohort = safe(text(form, "cohortId"));
  if (!id || !cohort) back({ error: "Choose a session to delete.", cohort });
  try {
    await prisma.$transaction(async (tx) => {
      const result = await tx.lmsSession.deleteMany({ where: { id, cohortId: cohort } });
      if (result.count !== 1) throw new LmsSessionError("That session no longer exists.", "NOT_FOUND", 404);
      await recordAdminAction(access.actor, { action: "LIVE_SESSION_DELETED", targetType: "lms_session", targetId: id, details: { cohort } }, tx);
    });
  } catch (failure) {
    back({ error: describe(failure), cohort, anchor: `live-${id}` });
  }
  done("Session deleted.", cohort);
}

/** Revenue access is granted explicitly by the super admin only. */
export async function setRevenuePartner(form: FormData) {
  const access = await getSirahWorkspaceAccess();
  if (!access || access.role !== "SUPER_ADMIN") redirect("/admin/sirah");
  const hostId = safe(text(form, "hostId"));
  const enable = text(form, "enabled") === "1";
  const actorEmail = access.actor.email || "Super Admin";
  const host = hostId ? await prisma.zoomHost.findFirst({ where: { id: hostId, active: true }, select: { id: true, email: true, revenuePartner: true } }) : null;
  if (!host) back({ error: "That active host no longer exists.", anchor: "revenue-partners" });
  await prisma.$transaction(async tx => {
    await tx.zoomHost.update({ where: { id: host.id }, data: { revenuePartner: enable } });
    await tx.sirahAccessAudit.create({ data: { actor: actorEmail, action: enable ? "REVENUE_PARTNER_GRANTED" : "REVENUE_PARTNER_REVOKED", targetEmail: host.email, fromStatus: host.revenuePartner ? "ENABLED" : "DISABLED", toStatus: enable ? "ENABLED" : "DISABLED" } });
    await recordAdminAction(access.actor, { action: enable ? "REVENUE_PARTNER_GRANTED" : "REVENUE_PARTNER_REVOKED", targetType: "zoom_host", targetId: host.id, details: { email: host.email } }, tx);
  });
  done(enable ? "Revenue access granted." : "Revenue access revoked.", "", "revenue-partners");
}

/** A host's agreed share: set it, or leave it empty to use the course default. Super admin only; audited. */
export async function setRevenueSharePercent(form: FormData) {
  const access = await getSirahWorkspaceAccess();
  if (!access || access.role !== "SUPER_ADMIN") redirect("/admin/sirah");
  const hostId = safe(text(form, "hostId"));
  let result: { changed: boolean; value: string | null };
  try { result = await setHostSharePercent(hostId, text(form, "share"), access.actor.email || "Super Admin"); }
  catch (failure) { back({ error: failure instanceof TeacherRevenueError ? failure.message : describe(failure), anchor: "revenue-partners" }); }
  if (result.changed) await recordAdminAction(access.actor, { action: "REVENUE_SHARE_SET", targetType: "zoom_host", targetId: hostId, details: { value: result.value } });
  revalidatePath("/seerah/classroom/teaching/revenue");
  done(!result.changed ? "Share unchanged." : result.value === null ? "Share cleared; the course default applies." : `Share set to ${Number(result.value)}%.`, "", "revenue-partners");
}

/** Assign a cohort's revenue to a teacher, or clear it. Super admin only; audited. */
export async function setCohortRevenueHostAction(form: FormData) {
  const access = await getSirahWorkspaceAccess();
  if (!access || access.role !== "SUPER_ADMIN") redirect("/admin/sirah");
  const batchCode = text(form, "batchCode");
  let result: Awaited<ReturnType<typeof setCohortRevenueHost>>;
  try { result = await setCohortRevenueHost(batchCode, text(form, "hostId"), access.actor.email || "Super Admin"); }
  catch (failure) { back({ error: failure instanceof TeacherRevenueError ? failure.message : describe(failure), anchor: "revenue-cohorts" }); }
  if (result.changed) {
    await recordAdminAction(access.actor, { action: result.to ? "REVENUE_COHORT_ASSIGNED" : "REVENUE_COHORT_UNASSIGNED", targetType: "sirah_cohort", targetId: result.batchCode, details: { from: result.from, to: result.to } });
  }
  revalidatePath("/seerah/classroom/teaching/revenue");
  done(!result.changed ? "Assignment unchanged." : result.to ? `${result.batchCode} revenue assigned to ${result.to.email}.` : `${result.batchCode} revenue unassigned.`, "", "revenue-cohorts");
}

/** Record an advance, or reduce one. Super admin only; each entry is kept with who and when. */
export async function recordTeacherAdvanceAction(form: FormData) {
  const access = await getSirahWorkspaceAccess();
  if (!access || access.role !== "SUPER_ADMIN") redirect("/admin/sirah");
  const hostId = safe(text(form, "hostId"));
  const kind = text(form, "kind") === "REDUCTION" ? "REDUCTION" : "ADVANCE";
  try {
    await recordTeacherAdvance(hostId, { kind, amount: text(form, "amount"), currency: text(form, "currency"), reason: text(form, "reason"), date: text(form, "date") }, access.actor.email || "Super Admin");
  } catch (failure) {
    back({ error: failure instanceof TeacherRevenueError ? failure.message : describe(failure), anchor: "revenue-partners" });
  }
  await recordAdminAction(access.actor, { action: kind === "ADVANCE" ? "TEACHER_ADVANCE_RECORDED" : "TEACHER_ADVANCE_REDUCED", targetType: "zoom_host", targetId: hostId, details: { amount: text(form, "amount"), currency: text(form, "currency") } });
  revalidatePath("/seerah/classroom/teaching/revenue");
  done(kind === "ADVANCE" ? "Advance recorded." : "Advance reduced.", "", "revenue-partners");
}
