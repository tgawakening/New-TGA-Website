import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { studentNoteTarget } from "@/lib/lms/student-notes";
import { NoteForm } from "@/components/sirah/notes/note-form";
import s from "@/components/indigo/classroom/classroom.module.css";
export const dynamic = "force-dynamic";
export default async function NotePage({ params }: { params: Promise<{ scope: string }> }) {
  const user = await getSessionIdentity(); if (!user) redirect("/login");
  const { scope } = await params;
  const target = await studentNoteTarget(user.id, scope); if (!target) notFound();
  const note = await prisma.studentLessonNote.findFirst({ where: { studentId: user.id, ...target } });
  const lesson = target.lessonId ? await prisma.sirahLesson.findUnique({ where: { id: target.lessonId }, select: { title: true } }) : await prisma.lmsSession.findUnique({ where: { id: target.sessionId! }, select: { title: true } });
  return <div className={s.page}><main className={s.wrap}><section className={s.section}>
    <Link href="/seerah/classroom">Classroom</Link><h1>Upload your notes</h1><p>{lesson?.title}</p>
    {note && <div className={s.card}><p><a href={`/api/sirah/notes/${note.id}`}>{note.filename}</a> ? {note.reviewed ? "Reviewed" : "Awaiting review"}</p>{note.feedback && <p>Feedback: {note.feedback}</p>}<p>Uploading a replacement sends it for review again.</p></div>}
    <NoteForm scope={scope} text={note?.text ?? ""} />
  </section></main></div>;
}
