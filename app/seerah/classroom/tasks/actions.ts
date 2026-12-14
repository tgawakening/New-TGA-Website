"use server";
import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { submitTask } from "@/lib/lms/tasks";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";

export type AnswerState = { error?: string; submittedAt?: string };
export async function submitTaskAnswer(_state: AnswerState, form: FormData): Promise<AnswerState> {
  const identity = await getSessionIdentity();
  if (!identity) return { error: "Please sign in again before submitting your answer." };
  // Files and/or a Google Docs link; typed answers are no longer collected.
  const id = form.get("taskId"), link = form.get("link");
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,191}$/.test(id)) return { error: "This task is not available." };
  try {
    const tokens = form.getAll("attachmentToken");
    if (tokens.length > 5 || tokens.some(token => typeof token !== "string")) throw new Error("Choose up to 5 files.");
    const attachments = await Promise.all((tokens as string[]).map(token => verifyDirectUpload(token, "task", id, identity.id)));
    const result = await submitTask(identity.id, id, null, typeof link === "string" ? link : "", attachments);
    // In-app previews and thumbnails for the uploaded files (Phase 2 pipeline).
    for (const fileId of result.attachmentIds) await enqueueTargetPreview("task-file", fileId);
  }
  catch (cause) { return { error: cause instanceof Error && !cause.constructor.name.startsWith("Prisma") ? cause.message : "Your answer could not be saved. Please try again." }; }
  revalidatePath(`/seerah/classroom/tasks/${id}`);
  revalidatePath("/seerah/classroom/schedule");
  revalidatePath("/seerah/classroom");
  return { submittedAt: new Date().toISOString() };
}
