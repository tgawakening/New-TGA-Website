import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { ReviewWorkspaceLive } from "@/components/classwork/review-workspace-live";
import { ReviewWorkspaceSkeleton } from "@/components/classwork/skeletons";
import { classworkShell } from "@/lib/classwork/shell";
import { canReviewTask, currentReviewer, type Reviewer } from "@/lib/classwork/policy";
import { commentBank, loadSubmission, rubricFor, startReviewIfNew, taskRoster } from "@/lib/classwork/review";
import { canChooseTaskRubric, rubricOptions } from "@/lib/classwork/rubrics";
import { BUILT_IN_RUBRIC_ID, isUnreviewed } from "@/lib/classwork/status";
import { reviewerTaskResources } from "@/lib/classwork/task-resources";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Review work | The Global Awakening" };

/* The review workspace for one task. canReviewTask runs before anything else,
 * then canReviewSubmission per student (inside taskRoster / loadSubmission). */
export default async function ReviewTaskPage({ params, searchParams }: { params: Promise<{ taskId: string }>; searchParams: Promise<{ s?: string; filter?: string }> }) {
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
  const { taskId } = await params;
  if (!reviewer || !(await canReviewTask(reviewer, taskId))) notFound();
  const query = await searchParams;
  return (
    <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
      <Suspense fallback={<ReviewWorkspaceSkeleton />}>
        <Content reviewer={reviewer} taskId={taskId} chosenId={query.s} filter={query.filter === "unreviewed" ? "unreviewed" : "all"} />
      </Suspense>
    </AppShell>
  );
}

async function Content({ reviewer, taskId, chosenId, filter }: { reviewer: Reviewer; taskId: string; chosenId?: string; filter: "all" | "unreviewed" }) {
  const first = await taskRoster(reviewer, taskId);
  if (!first) notFound();
  const pool = filter === "unreviewed" ? first.entries.filter((e) => isUnreviewed(e.status)) : first.entries;
  const chosen = pool.find((e) => e.id === chosenId) ?? pool[0] ?? null;
  // Opening work moves it from SUBMITTED to IN_REVIEW.
  if (chosen) await startReviewIfNew(reviewer, chosen.id);
  const [current, rubric, bank, roster, resources, options, canChange] = await Promise.all([
    chosen ? loadSubmission(reviewer, chosen.id) : Promise.resolve(null),
    rubricFor(taskId),
    commentBank(reviewer),
    taskRoster(reviewer, taskId),
    // canReviewTask already passed; each file is checked again with canViewFile.
    reviewerTaskResources(taskId),
    rubricOptions(reviewer),
    canChooseTaskRubric(reviewer, taskId),
  ]);
  const all = roster?.entries ?? first.entries;
  return (
    <ReviewWorkspaceLive
      data={{
        basePath: `/review/tasks/${encodeURIComponent(taskId)}`,
        queueHref: "/review",
        task: first.task,
        resources,
        // "Unreviewed only" keeps the open student in the list after a decision.
        roster: filter === "unreviewed" ? all.filter((e) => isUnreviewed(e.status) || e.id === chosen?.id) : all,
        counts: { total: all.length, unreviewed: all.filter((e) => isUnreviewed(e.status)).length, ready: all.filter((e) => e.status === "REVIEWED" || e.status === "RETURNED_FOR_REVISION").length },
        filter,
        current,
        rubric: rubric.levels,
        rubricChoice: { currentId: rubric.templateId ?? BUILT_IN_RUBRIC_ID, name: rubric.name, options, canChange, manageHref: "/review/rubrics" },
        bank,
      }}
    />
  );
}
