import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildPreviewPayload, PREVIEW_URL_SECONDS } from "@/lib/files/preview-payload";
import { parsePreviewStatus } from "@/lib/files/preview-status";
import { fileStore } from "@/lib/files/storage";
import { removeTargetPreviewObjects, retryTargetPreview } from "@/lib/files/preview-pipeline";
import { deletePrivateAttachment } from "@/lib/sirah/direct-upload";
import { isId, studentCohort, type Reviewer } from "@/lib/classwork/policy";
import { lmsContentAvailable } from "@/lib/lms/content";
import { studentStandaloneRecordings } from "@/lib/lms/external-recordings";
import { cleanDoc, docFromText, isEmptyDoc, MAX_NOTE_JSON, MAX_NOTE_TEXT, noteHash, noteText, type NoteDoc } from "./doc";
import { noteFileAccess, reviewerMayReadSession, reviewerSessionIds, studentNoteSession } from "./policy";

/* Student class notes: one ClassNote per student per class (LmsSession) or
 * standalone recording (LmsResource id, kept in ClassNote.sessionId),
 * holding formatted text and/or up to MAX_NOTE_FILES uploaded files. Every
 * function here runs its lib/notes/policy check FIRST. */

export const MAX_NOTE_FILES = 10;

export class NotesError extends Error {}

export type NoteFile = { id: string; fileName: string; contentType: string; sizeBytes: number };
export type StudentNote = { id: string; doc: NoteDoc; updatedAt: string; files: NoteFile[] };

const FILE_SELECT = { id: true, noteId: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true } as const;
const toFile = (f: { id: string; fileName: string; contentType: string; sizeBytes: number }): NoteFile => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, sizeBytes: f.sizeBytes });

/** The formatted note, or its plain text when it has none. `body` wins when the
 * two differ: only code from before formatting writes it on its own. */
function storedDoc(note: { body: string | null; content: unknown }): NoteDoc {
  const body = note.body ?? "";
  const doc = note.content ? cleanDoc(note.content) : null;
  return doc && noteText(doc) === body.trim() ? doc : docFromText(body);
}

/* ---------- Student: own note only ---------- */

/** The student's own note for this class: null when there is none yet; undefined when the class is not theirs. */
export async function studentNote(userId: string, sessionId: string): Promise<StudentNote | null | undefined> {
  if (!(await studentNoteSession(userId, sessionId))) return undefined;
  const note = await prisma.classNote.findUnique({ where: { sessionId_studentUserId: { sessionId, studentUserId: userId } } });
  if (!note) return null;
  const files = await prisma.classNoteFile.findMany({ where: { noteId: note.id }, select: FILE_SELECT, orderBy: { createdAt: "asc" } });
  return { id: note.id, doc: storedDoc(note), updatedAt: note.updatedAt.toISOString(), files: files.map(toFile) };
}

export type VerifiedUpload = { key: string; filename: string; type: string; size: number };

const noteKey = (sessionId: string, userId: string) => ({ sessionId_studentUserId: { sessionId, studentUserId: userId } });

/** The note changed after the version this save was started from. */
export class NoteConflictError extends Error {}

/**
 * Save the formatted text of the student's own note (one per student and
 * class). `base` is the updatedAt of the version it was started from ("" for
 * none): when the note has changed since, nothing is written. The check and
 * the write are one statement, so two devices saving at once cannot both win.
 * Returns the new version, or null when the note ended up with neither text
 * nor files and is gone.
 */
export async function saveNoteDoc(userId: string, sessionId: string, input: { base: string; doc: unknown }): Promise<string | null> {
  const ref = await studentNoteSession(userId, sessionId);
  if (!ref) throw new NotesError("This class is not available.");
  const doc = cleanDoc(input.doc);
  const body = noteText(doc);
  if (body.length > MAX_NOTE_TEXT || JSON.stringify(doc).length > MAX_NOTE_JSON) throw new NotesError(`These notes are too long to save. The limit is about ${MAX_NOTE_TEXT.toLocaleString("en-GB")} characters.`);
  const empty = isEmptyDoc(doc);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.classNote.findUnique({ where: noteKey(sessionId, userId) });
    if (!existing) {
      if (empty) return null;
      try {
        const created = await tx.classNote.create({ data: { sessionId, studentUserId: userId, body, content: doc as Prisma.InputJsonValue } });
        return created.updatedAt.toISOString();
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new NoteConflictError();
        throw error;
      }
    }
    if (existing.updatedAt.toISOString() !== input.base) throw new NoteConflictError();
    if (noteHash(storedDoc(existing)) === noteHash(doc)) return input.base;
    const version = { id: existing.id, updatedAt: existing.updatedAt };
    if (empty && !(await tx.classNoteFile.count({ where: { noteId: existing.id } }))) {
      if (!(await tx.classNote.deleteMany({ where: version })).count) throw new NoteConflictError();
      return null;
    }
    // Always later than the version it replaces, so versions never repeat.
    const updatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1));
    const { count } = await tx.classNote.updateMany({ where: version, data: { body: empty ? null : body, content: doc as Prisma.InputJsonValue, updatedAt } });
    if (!count) throw new NoteConflictError();
    return updatedAt.toISOString();
  });
}

/**
 * Add the verified uploads to the student's own note and remove the listed
 * files of THIS note (ids of any other note are ignored). The text and its
 * version are left alone, so this never collides with autosave. Creates the
 * note for a first file; deletes it when neither text nor files are left.
 */
export async function saveNoteFiles(userId: string, sessionId: string, input: { add: VerifiedUpload[]; remove: string[] }) {
  const ref = await studentNoteSession(userId, sessionId);
  if (!ref) throw new NotesError("This class is not available.");
  const remove = input.remove.filter(isId);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.classNote.findUnique({ where: noteKey(sessionId, userId) });
    const removed = existing && remove.length ? await tx.classNoteFile.findMany({ where: { noteId: existing.id, id: { in: remove } }, select: { id: true, fileKey: true } }) : [];
    if (removed.length) await tx.classNoteFile.deleteMany({ where: { noteId: existing!.id, id: { in: removed.map((f) => f.id) } } });
    const kept = existing ? await tx.classNoteFile.count({ where: { noteId: existing.id } }) : 0;
    if (kept + input.add.length > MAX_NOTE_FILES) throw new NotesError(`A class's notes can have up to ${MAX_NOTE_FILES} files. Remove one to add another.`);
    if (kept + input.add.length === 0) {
      if (existing && isEmptyDoc(storedDoc(existing))) await tx.classNote.delete({ where: { id: existing.id } });
      return { addedIds: [] as string[], removed };
    }
    const note = existing ?? (await tx.classNote.create({ data: { sessionId, studentUserId: userId, body: null } }));
    const addedIds: string[] = [];
    for (const file of input.add) {
      const row = await tx.classNoteFile.create({ data: { noteId: note.id, fileKey: file.key, fileName: file.filename.slice(0, 191), contentType: file.type, sizeBytes: file.size, previewStatus: "PENDING" }, select: { id: true } });
      addedIds.push(row.id);
    }
    return { addedIds, removed };
  });
}

export type MyNote = { id: string; title: string; href: string; date: string; text: string; files: number; updatedAt: string };

/** Every note the student keeps, newest first, for the classes and recordings
 * they can open now (the rule of studentNoteSession). */
export async function myNotes(userId: string, now = new Date()): Promise<MyNote[]> {
  const cohortId = await studentCohort(userId, now);
  if (!cohortId) return [];
  const notes = await prisma.classNote.findMany({ where: { studentUserId: userId }, orderBy: { updatedAt: "desc" }, take: 500 });
  if (!notes.length) return [];
  const [sessions, recordings, counts] = await Promise.all([
    prisma.lmsSession.findMany({ where: { id: { in: notes.map((n) => n.sessionId) }, cohortId }, select: { id: true, title: true, startsAt: true, status: true } }),
    lmsContentAvailable().then((ok) => (ok ? studentStandaloneRecordings(userId, now) : [])),
    fileCounts(notes.map((n) => n.id)),
  ]);
  const places = new Map<string, { title: string; href: string; date: Date }>();
  for (const r of recordings) places.set(r.id, { title: r.title, href: `/classes/recordings/${encodeURIComponent(r.id)}`, date: r.createdAt });
  for (const s of sessions) if (s.status !== "CANCELLED") places.set(s.id, { title: s.title, href: `/classes/${encodeURIComponent(s.id)}`, date: s.startsAt });
  return notes.flatMap((n) => {
    const place = places.get(n.sessionId);
    return place ? [{ id: n.id, title: place.title, href: `${place.href}?notes=open`, date: place.date.toISOString(), text: noteText(storedDoc(n)), files: counts.get(n.id) ?? 0, updatedAt: n.updatedAt.toISOString() }] : [];
  });
}

/** Best effort, after the database write: the removed files' objects and previews. */
export async function deleteNoteFileObjects(removed: { id: string; fileKey: string }[]) {
  await Promise.allSettled(removed.flatMap((f) => [deletePrivateAttachment(f.fileKey), removeTargetPreviewObjects("note-file", f.id, "attachment")]));
}

/* ---------- Staff and teachers: read-only review ---------- */

export type ReviewNote = { id: string; studentId: string; studentName: string; doc: NoteDoc; createdAt: string; updatedAt: string; files: NoteFile[] };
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
      doc: storedDoc(n),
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
