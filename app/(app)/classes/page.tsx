import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { LiveClassesView, type LiveSegment } from "@/components/classwork/live-classes-view";
import { LiveClassesSkeleton } from "@/components/classwork/skeletons";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classworkShell } from "@/lib/classwork/shell";
import { liveClasses } from "@/lib/classwork/live-classes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Classes | The Global Awakening" };

/* Live Classes (student). The paid + active rule (studentSchedule) decides
 * everything: without it the page shows the enrolment state and reads nothing. */
export default async function LiveClassesPage({ searchParams }: { searchParams: Promise<{ view?: string; layout?: string }> }) {
  const shell = await classworkShell("student");
  if (!shell?.userId) redirect("/login?next=/classes");
  const { view, layout } = await searchParams;
  return (
    <AppShell viewer={shell.viewer} activeId="live" forcedView="student">
      <ViewerTimeZoneSync />
      <div className="text-lg">
        <Suspense fallback={<LiveClassesSkeleton />}>
          <Content userId={shell.userId} view={view} layout={layout === "list" ? "list" : "grid"} />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function Content({ userId, view, layout }: { userId: string; view?: string; layout: "grid" | "list" }) {
  const data = await liveClasses(userId, classroomClock(await viewerTimeZone()));
  const segment: LiveSegment = view === "recordings" || view === "upcoming" || view === "live" ? view : data.live.length ? "live" : "upcoming";
  return <LiveClassesView data={data} segment={segment} layout={layout} />;
}
