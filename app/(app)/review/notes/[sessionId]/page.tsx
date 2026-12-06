import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { SessionNotes } from "@/components/classwork/notes-review";
import { ReviewQueueSkeleton } from "@/components/classwork/skeletons";
import { classworkShell } from "@/lib/classwork/shell";
import { currentReviewer, isId, type Reviewer } from "@/lib/classwork/policy";
import { reviewerMayReadSession } from "@/lib/notes/policy";
import { sessionNotes } from "@/lib/notes/notes";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Class notes | The Global Awakening" };

/* Every student's notes for one class, read-only. reviewerMayReadSession runs
 * before anything else: staff, or the class's own teacher. Otherwise a 404. */
export default async function SessionNotesPage({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ student?: string }> }) {
  const shell = await classworkShell("staff");
  const { sessionId } = await params;
  if (!shell) redirect(`/login?next=/review/notes/${encodeURIComponent(sessionId)}`);
  const reviewer = await currentReviewer();
  // Launch gate (lib/app/launch-flags): Review is Coming soon for teachers and
  // nothing is loaded; Super Admin and Managers keep it.
  if (reviewer && !featureOpen("review", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
        <ComingSoon feature="review" view="teacher" />
      </AppShell>
    );
  }
  if (!reviewer || !(await reviewerMayReadSession(reviewer, sessionId))) notFound();
  const student = (await searchParams).student;
  return (
    <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
      <Suspense fallback={<ReviewQueueSkeleton />}>
        <Content reviewer={reviewer} sessionId={sessionId} studentId={isId(student) ? student : null} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ reviewer, sessionId, studentId }: { reviewer: Reviewer; sessionId: string; studentId: string | null }) {
  const [data, timeZone] = await Promise.all([sessionNotes(reviewer, sessionId, studentId), viewerTimeZone()]);
  if (!data) notFound();
  return <SessionNotes data={data} staff={reviewer.kind === "staff"} studentId={studentId} timeZone={timeZone ?? undefined} />;
}
