"use server";

import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { submitTask } from "@/lib/lms/tasks";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";
import { addComment, ClassworkError, loadSubmission, type ReviewSubmission } from "@/lib/classwork/review";

/* Student classwork actions. The signed-in identity comes from the server
 * session only; submitTask re-checks enrolment and task visibility, and the
 * comment path re-checks canViewSubmission. */

type SubmitState = { error?: string; submittedAt?: string };

export async function submitWork(_state: SubmitState, form: FormData): Promise<SubmitState> {
  const identity = await getSessionIdentity();
  if (!identity) return { error: "Please sign in again before handing in your work." };
  // Files and/or a Google Docs link. Typed notes are no longer collected (null
  // leaves any earlier notes on the submission as they were).
  const id = form.get("taskId"), link = form.get("link");
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,191}$/.test(id)) return { error: "This task is not available." };
  try {
    const tokens = form.getAll("attachmentToken");
    if (tokens.length > 5 || tokens.some((t) => typeof t !== "string")) throw new Error("Choose up to 5 files.");
    const files = await Promise.all((tokens as string[]).map((token) => verifyDirectUpload(token, "task", id, identity.id)));
    const result = await submitTask(identity.id, id, null, typeof link === "string" ? link : "", files);
    for (const fileId of result.attachmentIds) await enqueueTargetPreview("task-file", fileId);
  } catch (cause) {
    return { error: cause instanceof Error && !cause.constructor.name.startsWith("Prisma") ? cause.message : "Your work could not be saved. Please try again." };
  }
  revalidatePath(`/classes/tasks/${id}`);
  revalidatePath("/classes", "layout");
  revalidatePath("/today");
  return { submittedAt: new Date().toISOString() };
}

export async function studentReply(submissionId: string, body: string): Promise<{ ok: true; data: ReviewSubmission } | { ok: false; error: string }> {
  const identity = await getSessionIdentity();
  if (!identity) return { ok: false, error: "Please sign in again." };
  const viewer = { kind: "student" as const, actorId: identity.id, name: identity.fullName };
  try {
    await addComment(viewer, submissionId, { body });
    const data = await loadSubmission(viewer, submissionId);
    return data ? { ok: true, data } : { ok: false, error: "That work is not available." };
  } catch (error) {
    return { ok: false, error: error instanceof ClassworkError ? error.message : "Your message could not be sent." };
  }
}
