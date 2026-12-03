"use server";

import { revalidatePath } from "next/cache";
import { currentReviewer, loadSubmissionRef } from "@/lib/classwork/policy";
import {
  addAnnotation,
  addComment,
  ClassworkError,
  deleteAnnotation,
  loadSubmission,
  releaseSubmissions,
  ReviewAction,
  saveToBank,
  scoreSubmission,
  setReviewState,
  type ReviewSubmission,
  type TaskRubric,
} from "@/lib/classwork/review";
import { setTaskRubric } from "@/lib/classwork/rubrics";

/* Review workspace actions. Each resolves the signed-in reviewer on the server
 * and the domain function checks canReviewSubmission for THAT submission
 * before it reads or writes; nothing here trusts the browser's word. */

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

function failed(error: unknown): { ok: false; error: string } {
  if (error instanceof ClassworkError) return { ok: false, error: error.message };
  console.error("[classwork] review action failed", error instanceof Error ? error.name : "error");
  return { ok: false, error: "That could not be saved. Please try again." };
}

async function refreshed(submissionId: string): Promise<Result<ReviewSubmission>> {
  const submission = await loadSubmission(await currentReviewer(), submissionId);
  return submission ? { ok: true, data: submission } : { ok: false, error: "That submission is not available." };
}

async function touch(submissionId: string) {
  const ref = await loadSubmissionRef(submissionId);
  if (ref) revalidatePath(`/review/tasks/${ref.taskId}`);
  revalidatePath("/review");
}

export async function reviewSetState(submissionId: string, action: string): Promise<Result<ReviewSubmission>> {
  try {
    const parsed = ReviewAction.exclude(["start"]).parse(action);
    await setReviewState(await currentReviewer(), submissionId, parsed);
    await touch(submissionId);
    return refreshed(submissionId);
  } catch (error) {
    return failed(error);
  }
}

export async function reviewRelease(submissionIds: string[]): Promise<Result<{ released: number; notified: number }>> {
  try {
    if (!Array.isArray(submissionIds)) throw new ClassworkError("Nothing to return.");
    const result = await releaseSubmissions(await currentReviewer(), submissionIds.map(String));
    revalidatePath("/review", "layout");
    return { ok: true, data: result };
  } catch (error) {
    return failed(error);
  }
}

export async function reviewComment(submissionId: string, body: string, isPrivate: boolean): Promise<Result<ReviewSubmission>> {
  try {
    await addComment(await currentReviewer(), submissionId, { body, isPrivate: isPrivate === true });
    return refreshed(submissionId);
  } catch (error) {
    return failed(error);
  }
}

export async function reviewAnnotate(submissionId: string, input: unknown): Promise<Result<ReviewSubmission>> {
  try {
    await addAnnotation(await currentReviewer(), submissionId, input);
    return refreshed(submissionId);
  } catch (error) {
    return failed(error);
  }
}

export async function reviewDeleteAnnotation(submissionId: string, annotationId: string): Promise<Result<ReviewSubmission>> {
  try {
    await deleteAnnotation(await currentReviewer(), annotationId);
    return refreshed(submissionId);
  } catch (error) {
    return failed(error);
  }
}

export async function reviewScore(submissionId: string, level: number): Promise<Result<ReviewSubmission>> {
  try {
    await scoreSubmission(await currentReviewer(), submissionId, level);
    await touch(submissionId);
    return refreshed(submissionId);
  } catch (error) {
    return failed(error);
  }
}

export async function reviewSaveToBank(body: string): Promise<Result<{ id: string }>> {
  try {
    return { ok: true, data: await saveToBank(await currentReviewer(), body) };
  } catch (error) {
    return failed(error);
  }
}

export async function reviewRefresh(submissionId: string): Promise<Result<ReviewSubmission>> {
  return refreshed(submissionId);
}

/** Choose the rubric a task is scored against (the built-in id resets it). */
export async function reviewSetRubric(taskId: string, templateId: string): Promise<Result<TaskRubric>> {
  try {
    const rubric = await setTaskRubric(await currentReviewer(), String(taskId), String(templateId));
    revalidatePath(`/review/tasks/${taskId}`);
    return { ok: true, data: rubric };
  } catch (error) {
    return failed(error);
  }
}
