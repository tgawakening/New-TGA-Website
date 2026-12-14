import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { loadShell, ShellPage, STUDENT_FIRST } from "@/components/app/shell-page";
import { ClassroomOverview } from "@/components/indigo/classroom/classroom-overview";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { studentAccessPaused } from "@/lib/sirah/access-paused.server";
import { AccessPausedNotice } from "@/components/app/access-paused-notice";
import { lmsSessionsAvailable, studentSchedule } from "@/lib/lms/schedule";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { studentPhase5 } from "@/lib/lms/student-phase5";
import { studentExternalRecordings, studentStandaloneRecordings } from "@/lib/lms/external-recordings";
import { recordingsAvailable, studentRecordings, watchPath } from "@/lib/lms/recordings";
import { studentTaskList } from "@/lib/lms/tasks";
import {
  getClassroomData,
  getCompletedLessonIds,
  getSirahStudentAccess,
  sirahClassroomAvailable,
} from "@/services/sirah-classroom.service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `Classroom | ${SIRAH_TITLE}`,
  robots: { index: false, follow: false },
};

export default async function SirahClassroomPage({ searchParams }: { searchParams?: Promise<{ tab?: string }> } = {}) {
  const { user, allowed } = await getSirahStudentAccess();
  if (!user) redirect("/login");
  if (!allowed) {
    // Say why the classroom is closed (display only: nothing below is read).
    // Without a Sīrah order (staff, legacy accounts) keep the old redirect.
    const paused = await studentAccessPaused(user.id);
    if (!paused || paused.reason === "NO_ORDER") redirect("/dashboard");
    return (
      <ShellPage activeId="classroom" shell={await loadShell(STUDENT_FIRST)}>
        <div className="flex flex-col gap-6 text-lg">
          <header className="flex flex-col gap-2">
            <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Classroom</h1>
            <p className="text-lg text-muted-foreground">{SIRAH_TITLE}</p>
          </header>
          <AccessPausedNotice paused={paused} />
        </div>
      </ShellPage>
    );
  }

  const ready = await sirahClassroomAvailable();
  const [data, completedIds] = ready
    ? await Promise.all([getClassroomData(), getCompletedLessonIds(user.id)])
    : [{ lessons: [], courseMaterials: [], announcements: [] }, new Set<string>()];
  const now = new Date();
  // Live Zoom classes for the student's cohort, by the same paid + active rule.
  const live = (await lmsSessionsAvailable()) ? await studentSchedule(user.id, now) : null;
  // Phase 5: the cohort's published resources and notices, calendar, inbox.
  const phase5 = await studentPhase5(user.id, now);
  const [recordings, external, standalone] = await Promise.all([
    live?.allowed && (await recordingsAvailable()) ? studentRecordings(user.id, now) : [],
    phase5 ? studentExternalRecordings(user.id, now) : [],
    phase5 ? studentStandaloneRecordings(user.id, now) : [],
  ]);
  const tasks = user.status === "ACTIVE" ? await studentTaskList(user.id, now) : [];

  return (
    <ShellPage activeId="classroom" shell={await loadShell(STUDENT_FIRST)}>
    <ClassroomOverview
      base="/seerah/classroom"
      chronicleTab={(await searchParams)?.tab}
      data={data}
      completedIds={completedIds}
      timezone={(await viewerTimeZone()) ?? user.studentProfile?.timezone}
      now={now}
      live={live?.allowed ? live : null}
      phase5={phase5}
      recordings={recordings.map((recording) => ({ sessionId: recording.sessionId, href: watchPath(recording.recordingId) }))}
      externalRecordings={external.flatMap((recording) => !recording.sessionId ? [] : recording.bunnyVideoId ? [{ id: recording.id, sessionId: recording.sessionId, title: recording.title, url: `/classes/${encodeURIComponent(recording.sessionId)}`, internal: true }] : recording.url ? [{ id: recording.id, sessionId: recording.sessionId, title: recording.title, url: recording.url }] : [])}
      standaloneRecordings={standalone.flatMap((recording) => recording.url || recording.bunnyVideoId ? [{ id: recording.id, title: recording.title, description: recording.originalFilename }] : [])}
      tasks={tasks.map((task) => ({ id: task.id, title: task.title, submitted: task.submissions.length > 0, sessionId: task.sessionId, recordingId: task.recordingId, externalRecordingId: task.externalRecordingId }))}
    />
    </ShellPage>
  );
}
