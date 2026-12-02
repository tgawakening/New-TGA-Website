import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { AppShell } from "@/components/app/app-shell";
import { TodaySkeleton } from "@/components/app/today/today-skeleton";
import { StudentTodayView } from "@/components/app/today/student-today";
import { TeacherTodayView } from "@/components/app/today/teacher-today";
import { OpsTodayView } from "@/components/app/today/ops-today";
import { FamilyTodayView } from "@/components/app/today/family-today";
import { pickView, resolveTodayViewer, type TodayViewer } from "@/lib/today/viewer";
import { loadStudentToday } from "@/lib/today/student";
import { loadTeacherToday } from "@/lib/today/teacher";
import { loadOpsToday } from "@/lib/today/ops";
import { loadFamilyToday } from "@/lib/today/guardian";
import type { AppView } from "@/lib/app/nav";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Today | The Global Awakening" };

/* The role-based home. Which views exist is decided on the server
 * (lib/today/viewer.ts) from the existing access rules; `?as=` can only pick
 * one of them. Each loader reads existing data only. */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ as?: string | string[] }> }) {
  const viewer = await resolveTodayViewer();
  if (!viewer) redirect("/login?next=/today");
  const view = pickView(viewer, (await searchParams).as);

  return (
    <AppShell
      viewer={{ name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings }}
      activeId="today"
    >
      <ViewerTimeZoneSync />
      <Suspense key={view} fallback={<TodaySkeleton view={view} />}>
        <TodayContent view={view} viewer={viewer} />
      </Suspense>
    </AppShell>
  );
}

async function TodayContent({ view, viewer }: { view: AppView; viewer: TodayViewer }) {
  const clock = classroomClock(await viewerTimeZone());
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: clock.timeZone }).format(now);

  switch (view) {
    case "student":
      if (!viewer.userId) return null;
      return <StudentTodayView date={date} data={await loadStudentToday(viewer.userId, viewer.firstName, clock, now)} />;
    case "teacher":
      return <TeacherTodayView date={date} data={await loadTeacherToday({ email: viewer.email }, viewer.firstName, clock, now)} />;
    case "family":
      return <FamilyTodayView date={date} data={await loadFamilyToday(viewer.firstName, clock, now)} />;
    default:
      if (!viewer.staffRole) return null;
      return <OpsTodayView date={date} data={await loadOpsToday(viewer.staffRole, viewer.firstName, clock, now)} />;
  }
}
