import type { NotesIndexData, SessionNotesData, StudentNote } from "./notes";

/* DESIGN PREVIEW ONLY: fictional sample notes for /preview/classwork. The file
 * ids ("notes", "photo", "doc") are the preview's sample files. */

const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

export function studentNoteFixture(now: Date): StudentNote {
  return {
    id: "note-1",
    body: "The boycott lasted about three years (617–619 CE).\n\n• Banū Hāshim and Banū al-Muṭṭalib were confined to the valley of Abū Ṭālib.\n• The pact was hung inside the Kaʿbah; termites ate all of it except the name of Allah.\n\nQuestion for Ustadh: why did some Quraysh leaders secretly send food?",
    updatedAt: ago(now, 3),
    files: [
      { id: "notes", fileName: "boycott-reading-notes.pdf", contentType: "application/pdf", sizeBytes: 412_000 },
      { id: "photo", fileName: "notebook-page.png", contentType: "image/png", sizeBytes: 1_820_000 },
    ],
  };
}

export function notesIndexFixture(now: Date, staff: boolean): NotesIndexData {
  const sessions = [
    { id: "s7", title: "The boycott of Banū Hāshim", startsAt: ago(now, 30), cohortId: "SIRAH-2026-A", teacher: "Ustadh Kareem", notes: 14, files: 9, lastUpdatedAt: ago(now, 3) },
    { id: "s6", title: "The first migration to Abyssinia", startsAt: ago(now, 198), cohortId: "SIRAH-2026-A", teacher: "Ustadh Kareem", notes: 11, files: 6, lastUpdatedAt: ago(now, 52) },
    { id: "s5", title: "Persecution in Makkah", startsAt: ago(now, 366), cohortId: "SIRAH-2026-A", teacher: "Ustadh Kareem", notes: 9, files: 3, lastUpdatedAt: ago(now, 140) },
  ];
  if (staff) sessions.splice(1, 0, { id: "s7b", title: "The boycott of Banū Hāshim", startsAt: ago(now, 28), cohortId: "SIRAH-2026-B", teacher: "Ustadha Sara", notes: 8, files: 5, lastUpdatedAt: ago(now, 20) });
  return {
    sessions,
    cohorts: staff ? ["SIRAH-2026-A", "SIRAH-2026-B"] : ["SIRAH-2026-A"],
    students: ["Maryam Siddiqui", "Yusuf Rahman", "Aisha Khan", "Ibrahim Ali"].map((name, i) => ({ id: `st${i}`, name })),
  };
}

export function sessionNotesFixture(now: Date, studentId: string | null): SessionNotesData {
  const students = [
    { id: "st0", name: "Maryam Siddiqui" },
    { id: "st1", name: "Yusuf Rahman" },
    { id: "st2", name: "Aisha Khan" },
  ];
  const notes = [
    { id: "n0", studentId: "st0", studentName: "Maryam Siddiqui", body: studentNoteFixture(now).body, createdAt: ago(now, 26), updatedAt: ago(now, 3), files: studentNoteFixture(now).files },
    { id: "n1", studentId: "st1", studentName: "Yusuf Rahman", body: "Timeline: 7th year of prophethood → pact signed → 3 years in the valley → pact ends.\nLesson: patience of Khadījah (RA) and Abū Ṭālib.", createdAt: ago(now, 24), updatedAt: ago(now, 20), files: [] },
    { id: "n2", studentId: "st2", studentName: "Aisha Khan", body: "", createdAt: ago(now, 22), updatedAt: ago(now, 22), files: [{ id: "doc", fileName: "mind-map.pdf", contentType: "application/pdf", sizeBytes: 230_000 }] },
  ];
  return {
    session: { id: "s7", title: "The boycott of Banū Hāshim", startsAt: ago(now, 30), cohortId: "SIRAH-2026-A", teacher: "Ustadh Kareem" },
    students,
    notes: studentId ? notes.filter((n) => n.studentId === studentId) : notes,
  };
}
