import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { RubricLibraryLive } from "@/components/classwork/rubric-library-live";
import { classworkShell } from "@/lib/classwork/shell";
import { currentReviewer } from "@/lib/classwork/policy";
import { listRubrics } from "@/lib/classwork/rubrics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rubrics | The Global Awakening" };

/* The rubric library and editor. currentReviewer() runs first: staff and the
 * teachers of a class may use it; anyone else gets a 404. What each reviewer
 * may edit is decided again on the server for every save (lib/classwork/rubrics). */
export default async function RubricsPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const shell = await classworkShell("staff");
  if (!shell) redirect("/login?next=/review/rubrics");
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
  const rubrics = await listRubrics(reviewer);
  if (!reviewer || !rubrics) notFound();
  const { edit } = await searchParams;
  const initialEdit = edit === "new" || rubrics.some((r) => r.id === edit) ? (edit ?? null) : null;
  return (
    <AppShell viewer={shell.viewer} activeId="review" forcedView={shell.view}>
      <RubricLibraryLive rubrics={rubrics} initialEdit={initialEdit} />
    </AppShell>
  );
}
