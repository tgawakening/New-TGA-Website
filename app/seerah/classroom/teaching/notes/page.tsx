import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { reviewScope } from "@/lib/lms/student-notes";
import { markNoteReviewed } from "@/app/seerah/classroom/notes/actions";
import s from "@/components/indigo/classroom/classroom.module.css";
export const dynamic = "force-dynamic";
export default async function ReviewNotes({ searchParams }: { searchParams: Promise<{ cohort?: string; lesson?: string; student?: string }> }) {
  const scope = await reviewScope(); if (!scope) redirect("/dashboard");
  const filters = await searchParams;
  const notes = await prisma.studentLessonNote.findMany({ where: {
    ...(scope.all ? {} : { cohortId: { in: scope.cohorts } }),
    ...(filters.cohort ? { cohortId: scope.all || scope.cohorts.includes(filters.cohort) ? filters.cohort : { in: [] } } : {}),
    ...(filters.lesson ? { OR: [{ lesson: { title: { contains: filters.lesson } } }, { session: { title: { contains: filters.lesson } } }] } : {}),
    ...(filters.student ? { student: { fullName: { contains: filters.student } } } : {}),
  }, include: { student: { select: { fullName: true } }, lesson: { select: { title: true } }, session: { select: { title: true } } }, orderBy: { updatedAt: "asc" } });
  return <div className={s.page}><main className={s.wrap}><section className={s.section}>
    <Link href="/seerah/classroom/teaching">Teaching</Link><h1>Review student notes</h1>
    <form method="get" className={s.card}><label>Cohort <input name="cohort" defaultValue={filters.cohort} /></label> <label>Lesson <input name="lesson" defaultValue={filters.lesson} /></label> <label>Student <input name="student" defaultValue={filters.student} /></label> <button type="submit">Filter</button> <Link href="/seerah/classroom/teaching/notes">Clear</Link></form>
    {!notes.length && <p>No notes match these filters.</p>}
    {notes.map(note => <article key={note.id} className={s.card}><h2>{note.student.fullName}</h2><p>{note.cohortId} ? {note.lesson?.title ?? note.session?.title} ? {note.reviewed ? "Reviewed" : "Awaiting review"}</p><p><a href={`/api/sirah/notes/${note.id}`}>{note.filename}</a></p>{note.text && <p>{note.text}</p>}
      <form action={markNoteReviewed}><input type="hidden" name="id" value={note.id} /><input type="hidden" name="version" value={note.updatedAt.toISOString()} /><label>Feedback <textarea name="feedback" defaultValue={note.feedback ?? ""} rows={3} maxLength={50000} /></label><button type="submit">Mark reviewed</button></form>
    </article>)}
  </section></main></div>;
}
