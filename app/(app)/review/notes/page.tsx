import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { NotesIndex } from "@/components/classwork/notes-review";
import { ReviewQueueSkeleton } from "@/components/classwork/skeletons";
import { classworkShell } from "@/lib/classwork/shell";
import { currentReviewer, isId, type Reviewer } from "@/lib/classwork/policy";
import { notesIndex } from "@/lib/notes/notes";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Student notes | The Global Awakening" };

/* Student notes, read-only. currentReviewer() runs first: a teacher sees the
 * classes they teach, staff see every class; anyone else gets a 404. */
export default async function NotesIndexPage({ searchParams }: { searchParams: Promise<{ cohort?: string; student?: string }> }) {
  const shell = await classworkShell("staff");
  if (!shell) redirect("/login?next=/review/notes");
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
  if (!reviewer) notFound();
  const params = await searchParams;
  const filters = {
    cohort: params.cohort && /^[A-Za-z0-9_.@+-]{1,191}$/.test(params.cohort) ? params.cohort : null,
    student: isId(params.student) ? params.student : null,
  };
  return (
    <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
      <Suspense fallback={<ReviewQueueSkeleton />}>
        <Content reviewer={reviewer} filters={filters} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ reviewer, filters }: { reviewer: Reviewer; filters: { cohort: string | null; student: string | null } }) {
  const [data, timeZone] = await Promise.all([notesIndex(reviewer, filters), viewerTimeZone()]);
  return <NotesIndex data={data} staff={reviewer.kind === "staff"} filters={filters} timeZone={timeZone ?? undefined} />;
}
