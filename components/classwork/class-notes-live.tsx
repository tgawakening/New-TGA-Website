"use client";

import { saveNote } from "@/app/(app)/classes/notes-actions";
import type { StudentNote } from "@/lib/notes/notes";
import { ClassNotes } from "./class-notes";

export function ClassNotesLive({ sessionId, note, timeZone }: { sessionId: string; note: StudentNote | null; timeZone?: string }) {
  return <ClassNotes sessionId={sessionId} note={note} save={saveNote} timeZone={timeZone} />;
}
