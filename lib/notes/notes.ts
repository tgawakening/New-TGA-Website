import "server-only";
import { prisma } from "@/lib/prisma";
import { buildPreviewPayload, PREVIEW_URL_SECONDS } from "@/lib/files/preview-payload";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import { removeTargetPreviewObjects, retryTargetPreview } from "@/lib/files/preview-pipeline";
import { deletePrivateAttachment } from "@/lib/sirah/direct-upload";
import { isId, type Reviewer } from "@/lib/classwork/policy";
import { noteFileAccess, reviewerMayReadSession, reviewerSessionIds, studentNoteSession } from "./policy";

/* Student class notes: one ClassNote per student per class (LmsSession) or
 * standalone recording (LmsResource id, kept in ClassNote.sessionId),
 * holding a typed body and/or up to MAX_NOTE_FILES uploaded files. Every
 * function here runs its lib/notes/policy check FIRST. */

export const MAX_NOTE_FILES = 10;
export const MAX_NOTE_BODY = 20_000;

export class NotesError extends Error {}

export type NoteFile = { id: string; fileName: string; contentType: string; sizeBytes: number };
export type StudentNote = { id: string; body: string; updatedAt: string; files: NoteFile[] };

const FILE_SELECT = { id: true, noteId: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true } as const;
const toFile = (f: { id: string; fileName: string; contentType: string; sizeBytes: number }): NoteFile => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes });

/* ---------- Student: own note only ---------- */

/** The student's own note for this class: null when there is none yet; undefined when the class is not theirs. */
export async function studentNote(userId: string, sessionId: string): Promise<StudentNote | null | undefined> {
  if (!(await studentNoteSession(userId, sessionId))) return undefined;
  const note = await prisma.classNote.findUnique({ where: { sessionId_studentUserId: { sessionId, studentUserId: userId } } });
  if (!note) return null;
  const files = await prisma.classNoteFile.findMany({ where: { noteId: note.id }, select: FILE_SELECT, orderBy: { createdAt: "asc" } });
  return { id: note.id, body: note.body ?? "", updatedAt: note.updatedAt.toISOString(), files: files.map(toFile) };
}

export type VerifiedUpload = { key: string; filename: string; type: string; size: number };

export function cleanBody(value: unknown) {
  const body = typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  if (body.length > MAX_NOTE_BODY) throw new NotesError(`Notes can be up to ${MAX_NOTE_BODY.toLocaleString("en-GB")} characters.`);
  return body;
}

/**
 * Create or update the student's own note for a class (upsert on session +
 * student). Adds the verified uploads, removes the listed files of THIS note
 * (ids of any other note are ignored), and deletes the note when it ends up
 * with neither text nor files. Returns the new file ids (to queue previews)
 * and the removed files (to delete their objects once the write committed).
 * `base` is the updatedAt of the note the student started from ("" for none):
 * a note saved again since then is never overwritten.
 */
export async function saveStudentNote(userId: string, sessionId: string, input: { body: unknown; base?: unknown; add: VerifiedUpload[]; remove: string[] }) {
  const ref = await studentNoteSession(userId, sessionId);
  if (!ref) throw new NotesError("This class is not available.");
  const body = cleanBody(input.body);
  const remove = input.remove.filter(isId);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.classNote.findUnique({ where: { sessionId_studentUserId: { sessionId, studentUserId: userId } }, select: { id: true, updatedAt: true } });
    if (existing && typeof input.base === "string" && input.base !== existing.updatedAt.toISOString())
      throw new NotesError("These notes were saved from another tab or device after you opened them, so nothing was changed. Your text is still here. Reload the page to choose which to keep.");
    const removed = existing && remove.length ? await tx.classNoteFile.findMany({ where: { noteId: existing.id, id: { in: remove } }, select: { id: true, fileKey: true } }) : [];
    if (removed.length) await tx.classNoteFile.deleteMany({ where: { noteId: existing!.id, id: { in: removed.map((f) => f.id) } } });
    const kept = existing ? await tx.classNoteFile.count({ where: { noteId: existing.id } }) : 0;
    if (kept + input.add.length > MAX_NOTE_FILES) throw new NotesError(`A class's notes can have up to ${MAX_NOTE_FILES} files. Remove one to add another.`);
    if (!body && kept + input.add.length === 0) {
      if (existing) await tx.classNote.delete({ where: { id: existing.id } });
      return { noteId: null, addedIds: [] as string[], removed };
    }
    const note = await tx.classNote.upsert({
      where: { sessionId_studentUserId: { sessionId, studentUserId: userId } },
      create: { sessionId, studentUserId: userId, body: body || null },
      update: { body: body || null, updatedAt: new Date() },
      select: { id: true },
    });
    const addedIds: string[] = [];
    for (const file of input.add) {
      const row = await tx.classNoteFile.create({ data: { noteId: note.id, fileKey: file.key, fileName: file.filename.slice(0, 191), contentType: file.type, sizeBytes: file.size, previewStatus: "PENDING" }, select: { id: true } });
      addedIds.push(row.id);
    }
    return { noteId: note.id, addedIds, removed };
  });
}

/** Best effort, after the database write: the removed files' objects and previews. */
export async function deleteNoteFileObjects(removed: { id: string; fileKey: string }[]) {
  await Promise.allSettled(removed.flatMap((f) => [deletePrivateAttachment(f.fileKey), removeTargetPreviewObjects("note-file", f.id, "attachment")]));
}

/* ---------- Staff and teachers: read-only review ---------- */

export type ReviewNote = { id: string; studentId: string; studentName: string; body: string; createdAt: string; updatedAt: string; files: NoteFile[] };
export type NotesSessionRow = { id: string; title: string; startsAt: string; cohortId: string; teacher: string; notes: number; files: number; lastUpdatedAt: string };
export type NotesIndexData = { sessions: NotesSessionRow[]; cohorts: string[]; students: { id: string; name: string }[] };
export type SessionNotesData = { session: Omit<NotesSessionRow, "notes" | "files" | "lastUpdatedAt">; notes: ReviewNote[]; students: { id: string; name: string }[] };

const INDEX_LIMIT = 2000;

async function namesById(ids: string[]) {
  const unique = [...new Set(ids)];
  const users = unique.length ? await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } }) : [];
  const map = new Map(users.map((u) => [u.id, u.fullName]));
  return (id: string) => map.get(id) ?? "Student";
}

async function sessionsById(ids: string[]) {
  const rows = ids.length ? await prisma.lmsSession.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, title: true, startsAt: true, cohortId: true, zoomHost: { select: { email: true } } } }) : [];
  const emails = [...new Set(rows.map((r) => r.zoomHost.email.trim().toLowerCase()))];
  const teachers = emails.length ? await prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true, fullName: true } }) : [];
  const teacherBy = new Map(teachers.map((t) => [t.email.trim().toLowerCase(), t.fullName]));
  return new Map(
    rows.map((r) => {
      const email = r.zoomHost.email.trim().toLowerCase();
      return [r.id, { id: r.id, title: r.title, startsAt: r.startsAt.toISOString(), cohortId: r.cohortId, teacher: teacherBy.get(email) ?? email.split("@")[0] }];
    }),
  );
}

async function fileCounts(noteIds: string[]) {
  const rows = noteIds.length ? await prisma.classNoteFile.findMany({ where: { noteId: { in: noteIds } }, select: { noteId: true } }) : [];
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.noteId, (counts.get(r.noteId) ?? 0) + 1);
  return counts;
}

/** Classes with student notes that this reviewer may read, newest activity first. */
export async function notesIndex(reviewer: Reviewer, filters: { cohort?: string | null; student?: string | null } = {}): Promise<NotesIndexData> {
  const scope = await reviewerSessionIds(reviewer);
  if (scope && !scope.length) return { sessions: [], cohorts: [], students: [] };
  const notes = await prisma.classNote.findMany({
    where: scope ? { sessionId: { in: scope } } : {},
    select: { id: true, sessionId: true, studentUserId: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
    take: INDEX_LIMIT,
  });
  const [sessions, name, counts] = await Promise.all([sessionsById(notes.map((n) => n.sessionId)), namesById(notes.map((n) => n.studentUserId)), fileCounts(notes.map((n) => n.id))]);
  const visible = notes.filter((n) => sessions.has(n.sessionId));
  const cohorts = [...new Set(visible.map((n) => sessions.get(n.sessionId)!.cohortId))].sort();
  const inCohort = visible.filter((n) => !filters.cohort || sessions.get(n.sessionId)!.cohortId === filters.cohort);
  const students = [...new Map(inCohort.map((n) => [n.studentUserId, { id: n.studentUserId, name: name(n.studentUserId) }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const picked = inCohort.filter((n) => !filters.student || n.studentUserId === filters.student);
  const rows = new Map<string, NotesSessionRow>();
  for (const n of picked) {
    const s = sessions.get(n.sessionId)!;
    const row = rows.get(s.id) ?? { ...s, notes: 0, files: 0, lastUpdatedAt: n.updatedAt.toISOString() };
    row.notes += 1;
    row.files += counts.get(n.id) ?? 0;
    if (n.updatedAt.toISOString() > row.lastUpdatedAt) row.lastUpdatedAt = n.updatedAt.toISOString();
    rows.set(s.id, row);
  }
  return { sessions: [...rows.values()].sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt)), cohorts, students };
}

/** Every student's note for one class (optionally one student), or null when the reviewer may not read it. */
export async function sessionNotes(reviewer: Reviewer, sessionId: string, studentId?: string | null): Promise<SessionNotesData | null> {
  if (!(await reviewerMayReadSession(reviewer, sessionId))) return null;
  const session = (await sessionsById([sessionId])).get(sessionId);
  if (!session) return null;
  const all = await prisma.classNote.findMany({ where: { sessionId }, orderBy: { updatedAt: "desc" } });
  const name = await namesById(all.map((n) => n.studentUserId));
  const students = all.map((n) => ({ id: n.studentUserId, name: name(n.studentUserId) })).sort((a, b) => a.name.localeCompare(b.name));
  const notes = studentId ? all.filter((n) => n.studentUserId === studentId) : all;
  const files = notes.length ? await prisma.classNoteFile.findMany({ where: { noteId: { in: notes.map((n) => n.id) } }, select: FILE_SELECT, orderBy: { createdAt: "asc" } }) : [];
  return {
    session,
    students,
    notes: notes.map((n) => ({
      id: n.id,
      studentId: n.studentUserId,
      studentName: name(n.studentUserId),
      body: n.body ?? "",
      createdAt: n.createdAt.toISOString(),
      updatedAt: n.updatedAt.toISOString(),
      files: files.filter((f) => f.noteId === n.id).map(toFile),
    })),
  };
}

/* ---------- Files in the shared viewer ---------- */

export async function noteFilePayload(fileId: string) {
  const allowed = await noteFileAccess(fileId);
  if (!allowed) return null;
  const { file } = allowed;
  return buildPreviewPayload({
    target: "note-file",
    id: file.id,
    title: file.fileName,
    file: { bucket: "attachment", key: file.fileKey, contentType: file.contentType, filename: file.fileName, size: file.sizeBytes },
    state: file,
    // The student owns the notes; their teachers may download them too.
    allowDownload: true,
    canRetry: true,
  });
}

export async function noteFileThumbnail(fileId: string) {
  const allowed = await noteFileAccess(fileId);
  if (!allowed?.file.thumbnailKey || parsePreviewStatus(allowed.file.previewStatus) !== "READY") return null;
  return fileStore("attachment").sign({ key: allowed.file.thumbnailKey, contentType: "image/png", filename: "thumbnail.png", inline: true, expiresIn: PREVIEW_URL_SECONDS });
}

export async function retryNoteFile(fileId: string) {
  if (!(await noteFileAccess(fileId))) return false;
  return retryTargetPreview("note-file", fileId);
}
