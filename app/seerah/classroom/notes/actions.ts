"use server";
import { revalidatePath } from "next/cache";
import { getSessionIdentity } from "@/lib/auth/session";
import { verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { studentNoteTarget, reviewScope } from "@/lib/lms/student-notes";
import { prisma } from "@/lib/prisma";

export type NoteState = { error?: string; saved?: boolean };
export async function saveNote(_state: NoteState, form: FormData): Promise<NoteState> {
  const user = await getSessionIdentity();
  const scope = form.get("scope"), token = form.get("uploadToken"), text = form.get("text");
  if (!user || typeof scope !== "string" || typeof token !== "string" || typeof text !== "string" || text.length > 50000) return { error: "Check the file and note text and try again." };
  try {
    const target = await studentNoteTarget(user.id, scope);
    if (!target) return { error: "This lesson is not available." };
    const file = await verifyDirectUpload(token, "note", scope, user.id);
    const unique = target.lessonId ? { studentId_cohortId_lessonId: { studentId: user.id, cohortId: target.cohortId, lessonId: target.lessonId } } : { studentId_cohortId_sessionId: { studentId: user.id, cohortId: target.cohortId, sessionId: target.sessionId! } };
    const data = { storageKey: file.key, filename: file.filename, contentType: file.type, sizeBytes: BigInt(file.size), text: text.trim() || null };
    await prisma.$transaction(async tx => {
      if (await tx.studentLessonNote.findUnique({ where: { storageKey: file.key } })) throw new Error("This upload has already been saved. Choose a new file.");
      await tx.studentLessonNote.upsert({ where: unique, create: { studentId: user.id, ...target, ...data }, update: { ...data, reviewed: false, feedback: null, reviewedBy: null, reviewedAt: null } });
    });
    revalidatePath(`/seerah/classroom/notes/${scope}`);
    return { saved: true };
  } catch (error) { return { error: error instanceof Error && !error.constructor.name.startsWith("Prisma") ? error.message : "Your notes could not be saved. Please try again." }; }
}

export async function markNoteReviewed(form: FormData) {
  const scope = await reviewScope();
  const id = form.get("id"), feedback = form.get("feedback"), version = form.get("version");
  if (!scope || !scope.reviewer || typeof id !== "string" || typeof feedback !== "string" || feedback.length > 50000 || typeof version !== "string") throw new Error("Not authorized or invalid feedback.");
  const at = new Date(version); if (Number.isNaN(at.getTime())) throw new Error("Invalid version.");
  const result = await prisma.studentLessonNote.updateMany({ where: { id, updatedAt: at, ...(scope.all ? {} : { cohortId: { in: scope.cohorts } }) }, data: { reviewed: true, feedback: feedback.trim() || null, reviewedBy: scope.reviewer, reviewedAt: new Date() } });
  if (!result.count) throw new Error("The note changed or is no longer available. Refresh and try again.");
  revalidatePath("/seerah/classroom/teaching/notes");
}
