import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { featureOpen } from "@/lib/app/launch-flags";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { SessionView, SESSION_TABS, type SessionTab } from "@/components/classwork/session-view";
import { SessionSkeleton } from "@/components/classwork/skeletons";
import { TaskPanelLive } from "@/components/classwork/task-panel-live";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classworkShell } from "@/lib/classwork/shell";
import { isId } from "@/lib/classwork/policy";
import { sessionPage } from "@/lib/classwork/live-classes";
import { studentTask } from "@/lib/classwork/student-task";
import { ClassDiscussionPanel } from "@/components/classwork/class-discussion";
import { majlisActor } from "@/lib/majlis/access";
import { classDiscussion } from "@/lib/majlis/class-group";
import { ClassNotesLive } from "@/components/classwork/class-notes-live";
import { studentNote } from "@/lib/notes/notes";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Class | The Global Awakening" };

/* The Session page. sessionPage() only finds a session in the student's own
 * paid + active cohort; anything else is a 404. */
export default async function SessionPage({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const shell = await classworkShell("student");
  const { sessionId } = await params;
  if (!shell?.userId) redirect(`/login?next=/classes/${encodeURIComponent(sessionId)}`);
  if (!isId(sessionId)) notFound();
  const requested = (await searchParams).tab;
  const tab = SESSION_TABS.find((t) => t.id === requested)?.id ?? "overview";
  return (
    <AppShell viewer={shell.viewer} activeId="live" forcedView="student">
      <ViewerTimeZoneSync />
      <div className="text-lg">
        <Suspense fallback={<SessionSkeleton />}>
          <Content userId={shell.userId} name={shell.viewer.name} sessionId={sessionId} tab={tab} community={featureOpen("majlis", shell.viewer.views)} />
        </Suspense>
      </div>
    </AppShell>
  );
}

async function Content({ userId, name, sessionId, tab, community }: { userId: string; name: string; sessionId: string; tab: SessionTab; community: boolean }) {
  const timeZone = await viewerTimeZone();
  const data = await sessionPage(userId, sessionId, classroomClock(timeZone));
  if (!data) notFound();
  // The student's own notes for this class: lib/notes/policy re-checks the class is theirs.
  const note = await studentNote(userId, sessionId);
  const first = tab === "task" && data.summary.tasks[0] ? await studentTask(userId, name, data.summary.tasks[0].id) : null;
  // The class's Majlis group, after the Majlis member gate (only on that tab,
  // and only while the Majlis is open to this viewer: lib/app/launch-flags).
  const discussion = tab === "discussion" && community ? <ClassDiscussionPanel data={await classDiscussion(await majlisActor(), data.cohortId)} /> : null;
  return (
    <SessionView
      data={data}
      tab={tab}
      basePath={`/classes/${encodeURIComponent(sessionId)}`}
      taskPanel={first ? <TaskPanelLive data={first} /> : null}
      discussion={discussion}
      community={community}
      notes={note === undefined ? null : <ClassNotesLive userId={userId} sessionId={sessionId} note={note} timeZone={timeZone ?? undefined} />}
      notesState={note === undefined ? null : { saved: Boolean(note) }}
    />
  );
}
