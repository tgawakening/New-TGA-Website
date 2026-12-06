"use server";

import { revalidatePath } from "next/cache";
import { currentReviewer } from "@/lib/classwork/policy";
import { ClassworkError } from "@/lib/classwork/review";
import { recordCurrentStaffAction } from "@/lib/audit/current-staff";
import { archiveRubric, listRubrics, saveRubric, type RubricSummary } from "@/lib/classwork/rubrics";

/* Rubric library actions. The signed-in reviewer is resolved on the server and
 * lib/classwork/rubrics checks what they may do; the browser's word is never trusted. */

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

function failed(error: unknown): { ok: false; error: string } {
  if (error instanceof ClassworkError) return { ok: false, error: error.message };
  console.error("[classwork] rubric action failed", error instanceof Error ? error.name : "error");
  return { ok: false, error: "That could not be saved. Please try again." };
}

async function library(): Promise<Result<RubricSummary[]>> {
  const rubrics = await listRubrics(await currentReviewer());
  revalidatePath("/review/rubrics");
  return rubrics ? { ok: true, data: rubrics } : { ok: false, error: "Sign in to edit rubrics." };
}

export async function rubricSave(id: string | null, input: unknown): Promise<Result<{ id: string; rubrics: RubricSummary[] }>> {
  try {
    const reviewer = await currentReviewer();
    const saved = await saveRubric(reviewer, typeof id === "string" && id ? id : null, input);
    await recordCurrentStaffAction({ action: id ? "RUBRIC_UPDATED" : "RUBRIC_CREATED", targetType: "rubric", targetId: saved.id }, reviewer?.kind === "staff");
    const rubrics = await library();
    return rubrics.ok ? { ok: true, data: { id: saved.id, rubrics: rubrics.data } } : rubrics;
  } catch (error) {
    return failed(error);
  }
}

export async function rubricArchive(id: string): Promise<Result<RubricSummary[]>> {
  try {
    const reviewer = await currentReviewer();
    await archiveRubric(reviewer, String(id));
    await recordCurrentStaffAction({ action: "RUBRIC_ARCHIVED", targetType: "rubric", targetId: String(id) }, reviewer?.kind === "staff");
    return library();
  } catch (error) {
    return failed(error);
  }
}
