import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { ReviewQueueSkeleton } from "@/components/classwork/skeletons";
import type { Reviewer } from "@/lib/classwork/policy";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { ReviewQueue } from "@/components/classwork/review-queue";
import { classworkShell } from "@/lib/classwork/shell";
import { currentReviewer } from "@/lib/classwork/policy";
import { reviewQueue } from "@/lib/classwork/queue";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review | The Global Awakening" };

/* The Review Queue. currentReviewer() runs first: a teacher sees their own
 * classes, staff see every class; anyone else gets a 404. */
export default async function ReviewQueuePage({ searchParams }: { searchParams: Promise<{ cohort?: string; teacher?: string }> }) {
  const shell = await classworkShell("staff");
  if (!shell) redirect("/login?next=/review");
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
  const clean = (v?: string) => (v && /^[A-Za-z0-9_.@+-]{1,191}$/.test(v) ? v : null);
  const filters = { cohort: clean(params.cohort), teacher: reviewer.kind === "staff" ? clean(params.teacher) : null };
  return (
    <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
      <Suspense fallback={<ReviewQueueSkeleton />}>
        <Content reviewer={reviewer} filters={filters} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ reviewer, filters }: { reviewer: Reviewer; filters: { cohort: string | null; teacher: string | null } }) {
  const data = await reviewQueue(reviewer, filters);
  return <ReviewQueue data={data} staff={reviewer.kind === "staff"} filters={filters} now={new Date()} />;
}
