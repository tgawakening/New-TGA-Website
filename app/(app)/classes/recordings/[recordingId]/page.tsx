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
import { notesTask } from "@/lib/classwork/status";
import { studentNote } from "@/lib/notes/notes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recording | The Global Awakening" };

/* A recording's own page, for one not tied to a class. recordingPage() only
 * finds a published recording under the student's paid + active cohort rule;
 * anything else is a 404. */
export default async function RecordingPage({ params, searchParams }: { params: Promise<{ recordingId: string }>; searchParams: Promise<{ notes?: string }> }) {
  const shell = await classworkShell("student");
  const { recordingId } = await params;
  if (!shell?.userId) redirect(`/login?next=/classes/recordings/${encodeURIComponent(recordingId)}`);
  if (!isId(recordingId)) notFound();
  const notesOpen = (await searchParams).notes === "open";
  return (
    <AppShell viewer={shell.viewer} activeId="live" forcedView="student">
      <ViewerTimeZoneSync />
      <div className="text-lg">
        <Suspense fallback={<SessionSkeleton />}>
          <Content userId={shell.userId} recordingId={recordingId} notesOpen={notesOpen} />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function Content({ userId, recordingId, notesOpen }: { userId: string; recordingId: string; notesOpen: boolean }) {
  const timeZone = await viewerTimeZone();
  const data = await recordingPage(userId, recordingId, classroomClock(timeZone));
  if (!data) notFound();
  // The student's own notes for this recording, scoped by its id: lib/notes/policy
  // independently re-checks that the student may watch it.
  const note = await studentNote(userId, recordingId);
  return <RecordingView data={data} notes={note === undefined ? null : { userId, scopeId: recordingId, note, task: notesTask(data.tasks), open: notesOpen }} />;
}
