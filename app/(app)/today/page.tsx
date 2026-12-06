import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { TodaySkeleton } from "@/components/app/today/today-skeleton";
import { StudentTodayView } from "@/components/app/today/student-today";
import { TeacherTodayView } from "@/components/app/today/teacher-today";
import { OpsTodayView } from "@/components/app/today/ops-today";
import { SponsorDashboard } from "@/components/sponsor/sponsor-dashboard";
import { pickView, resolveTodayViewer, type TodayViewer } from "@/lib/today/viewer";
import { loadStudentToday } from "@/lib/today/student";
import { loadTeacherToday } from "@/lib/today/teacher";
import { loadOpsToday } from "@/lib/today/ops";
import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsoredStudents } from "@/lib/sponsor/dashboard";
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
      viewer={{ name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings, viewLabels: viewer.viewLabels }}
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
      // Launch gate (lib/app/launch-flags): no "To review" tile while Review is Coming soon for this viewer.
      return <TeacherTodayView date={date} data={await loadTeacherToday({ email: viewer.email }, viewer.firstName, clock, now)} review={featureOpen("review", viewer.views)} />;
    case "sponsor": {
      // The Sponsor view: the same read-only dashboard as /sponsor, after the sponsor check.
      // Launch gate: the sponsor area is Coming soon for non-staff (lib/app/launch-flags).
      if (!featureOpen("sponsor", viewer.views)) return <ComingSoon feature="sponsor" />;
      const sponsor = await currentSponsor();
      if (!sponsor) return null;
      return <SponsorDashboard firstName={viewer.firstName} students={await sponsoredStudents(sponsor.userId, now)} basePath="/sponsor" />;
    }
    default:
      if (!viewer.staffRole) return null;
      return <OpsTodayView date={date} data={await loadOpsToday(viewer.staffRole, viewer.firstName, clock, now, viewer.staffLabel ?? undefined)} />;
  }
}
