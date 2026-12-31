import "server-only";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { recordingPage, sessionPage, type TaskLink } from "@/lib/classwork/live-classes";
import { enqueueTargetPreview } from "@/lib/files/preview-pipeline";
import { submitTask } from "@/lib/lms/tasks";
import { deletePrivateAttachment, storePrivateFile } from "@/lib/sirah/direct-upload";
import { isEmptyDoc } from "./doc";
import { NoteConflictError, NotesError, studentNote } from "./notes";
import { notePdf } from "./pdf";

/* The student's own note as a PDF: to download, or handed in for the class's
 * "notes" task. studentNote and sessionPage / recordingPage each check that the
 * class is the student's; submitTask applies the usual hand-in rules. */

type Student = { id: string; fullName: string };

/** The class or standalone recording a note belongs to, as its student sees it. */
async function noteClass(userId: string, scopeId: string, zone: string | null): Promise<{ title: string; tasks: TaskLink[] } | null> {
  const clock = classroomClock(zone);
  const session = await sessionPage(userId, scopeId, clock);
  if (session) return { title: session.summary.title, tasks: session.summary.tasks };
  const recording = await recordingPage(userId, scopeId, clock);
  return recording && { title: recording.title, tasks: recording.tasks };
}

async function load(student: Student, scopeId: string, zone: string | null) {
  const note = await studentNote(student.id, scopeId);
  const place = note === undefined ? null : await noteClass(student.id, scopeId, zone);
  if (!place) throw new NotesError("This class is not available.");
  if (!note || isEmptyDoc(note.doc)) throw new NotesError("There is nothing in these notes yet.");
  const when = `Saved ${classroomClock(zone).longDate.format(new Date(note.updatedAt))}`;
  const filename = `Class notes - ${place.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150)}.pdf`;
  return { note, place, filename, pdf: () => notePdf({ title: place.title, student: student.fullName, when, doc: note.doc }) };
}

export async function downloadNote(student: Student, scopeId: string, zone: string | null) {
  const { filename, pdf } = await load(student, scopeId, zone);
  return { filename, bytes: pdf() };
}

/** `base`: the version the student saw when they confirmed; nothing else is handed in. */
export async function handInNote(student: Student, scopeId: string, input: { taskId: string; base: string }, zone: string | null) {
  const { note, place, filename, pdf } = await load(student, scopeId, zone);
  if (note.updatedAt !== input.base) throw new NoteConflictError();
  const task = place.tasks.find((t) => t.id === input.taskId && t.type === "notes");
  if (!task) throw new NotesError("This class has no notes task to hand in to.");
  if (!task.maySubmit) throw new NotesError("Your teacher is looking at this work now. You can hand in again if they send it back.");
  const file = await storePrivateFile(pdf(), filename, "application/pdf");
  try {
    const { attachmentIds } = await submitTask(student.id, task.id, null, null, [file]);
    for (const id of attachmentIds) await enqueueTargetPreview("task-file", id).catch(() => undefined);
  } catch (error) {
    await deletePrivateAttachment(file.key).catch(() => undefined);
    // submitTask explains itself in plain Errors; database errors stay private.
    throw error instanceof Error && !error.constructor.name.startsWith("Prisma") ? new NotesError(error.message) : error;
  }
}
