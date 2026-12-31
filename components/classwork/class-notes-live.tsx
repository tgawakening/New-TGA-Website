"use client";

import { saveNote } from "@/app/(app)/classes/notes-actions";
import type { StudentNote } from "@/lib/notes/notes";
import { ClassNotes } from "./class-notes";

export function ClassNotesLive({ userId, sessionId, note, timeZone }: { userId: string; sessionId: string; note: StudentNote | null; timeZone?: string }) {
  return <ClassNotes key={`${userId}:${sessionId}`} userId={userId} sessionId={sessionId} note={note} save={saveNote} timeZone={timeZone} />;
}
