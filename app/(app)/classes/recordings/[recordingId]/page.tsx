import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { RecordingView } from "@/components/classwork/session-view";
import { SessionSkeleton } from "@/components/classwork/skeletons";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classworkShell } from "@/lib/classwork/shell";
import { isId } from "@/lib/classwork/policy";
import { recordingPage } from "@/lib/classwork/live-classes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recording | The Global Awakening" };

/* A recording's own page, for one not tied to a class. recordingPage() only
 * finds a published recording under the student's paid + active cohort rule;
 * anything else is a 404. */
export default async function RecordingPage({ params }: { params: Promise<{ recordingId: string }> }) {
  const shell = await classworkShell("student");
  const { recordingId } = await params;
  if (!shell?.userId) redirect(`/login?next=/classes/recordings/${encodeURIComponent(recordingId)}`);
  if (!isId(recordingId)) notFound();
  return (
    <AppShell viewer={shell.viewer} activeId="live" forcedView="student">
      <ViewerTimeZoneSync />
      <div className="text-lg">
        <Suspense fallback={<SessionSkeleton />}>
          <Content userId={shell.userId} recordingId={recordingId} />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function Content({ userId, recordingId }: { userId: string; recordingId: string }) {
  const data = await recordingPage(userId, recordingId, classroomClock(await viewerTimeZone()));
  if (!data) notFound();
  return <RecordingView data={data} />;
}
