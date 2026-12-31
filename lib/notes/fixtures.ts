import { cleanDoc, docFromText } from "./doc";
import type { MyNote, NotesIndexData, SessionNotesData, StudentNote } from "./notes";

/* DESIGN PREVIEW ONLY: fictional sample notes for /preview/classwork. The file
 * ids ("notes", "photo", "doc") are the preview's sample files. */

const ago = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

const t = (text: string, ...marks: string[]) => ({ type: "text", text, marks: marks.map((type) => ({ type })) });
const time = (seconds: number) => ({ type: "timestamp", attrs: { seconds } });
const p = (...content: object[]) => ({ type: "paragraph", content });
const SAMPLE_DOC = cleanDoc({
  content: [
    { type: "heading", attrs: { level: 2 }, content: [t("The boycott, 617–619 CE")] },
    p(time(94), t(" It lasted "), t("about three years", "bold"), t(". Banū Hāshim and Banū al-Muṭṭalib were confined to the valley of Abū Ṭālib.")),
    { type: "bulletList", content: [{ type: "listItem", content: [p(t("The pact hung inside the Kaʿbah"))] }, { type: "listItem", content: [p(t("Termites ate all of it "), t("except the name of Allah", "highlight"))] }] },
    p(t("بنو ہاشم نے تین سال تک "), t("صبر", "highlight"), t(" سے کام لیا۔ "), time(752)),
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p(t("Read the chapter on the pact"))] }, { type: "taskItem", attrs: { checked: false }, content: [p(t("Ask: why did some leaders secretly send food?"))] }] },
  ],
});

export function myNotesFixture(now: Date): MyNote[] {
  return [
    { id: "m1", title: "The boycott of Banū Hāshim", href: "/preview/classwork?screen=session&kind=past&notes=saved", date: ago(now, 150), text: "The boycott, 617–619 CE\n[1:34] It lasted about three years.\nTermites ate all of it except the name of Allah", files: 2, updatedAt: ago(now, 3) },
    { id: "m2", title: "Hijrah to Abyssinia", href: "#", date: ago(now, 320), text: "حبشہ کی ہجرت: نجاشی کا انصاف\nJaʿfar recited Sūrat Maryam", files: 0, updatedAt: ago(now, 52) },
    { id: "m3", title: "The first revelation", href: "#", date: ago(now, 480), text: "Iqraʾ: read, in the name of your Lord", files: 0, updatedAt: ago(now, 140) },
  ];
}

export function studentNoteFixture(now: Date): StudentNote {
  return {
    id: "note-1",
doc: SAMPLE_DOC,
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
    { id: "n0", studentId: "st0", studentName: "Maryam Siddiqui", doc: SAMPLE_DOC, createdAt: ago(now, 26), updatedAt: ago(now, 3), files: studentNoteFixture(now).files },
    { id: "n1", studentId: "st1", studentName: "Yusuf Rahman", doc: docFromText("Timeline: 7th year of prophethood → pact signed → 3 years in the valley → pact ends.\nLesson: patience of Khadījah (RA) and Abū Ṭālib."), createdAt: ago(now, 24), updatedAt: ago(now, 20), files: [] },
    { id: "n2", studentId: "st2", studentName: "Aisha Khan", doc: docFromText(""), createdAt: ago(now, 22), updatedAt: ago(now, 22), files: [{ id: "doc", fileName: "mind-map.pdf", contentType: "application/pdf", sizeBytes: 230_000 }] },
  ];
  return {
    session: { id: "s7", title: "The boycott of Banū Hāshim", startsAt: ago(now, 30), cohortId: "SIRAH-2026-A", teacher: "Ustadh Kareem" },
    students,
    notes: studentId ? notes.filter((n) => n.studentId === studentId) : notes,
  };
}
