import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { AppShell } from "@/components/app/app-shell";
import { PreviewTheme } from "@/components/app/preview-theme";
import { TodaySkeleton } from "@/components/app/today/today-skeleton";
import { StudentTodayView } from "@/components/app/today/student-today";
import { TeacherTodayView } from "@/components/app/today/teacher-today";
import { featureOpen } from "@/lib/app/launch-flags";
import { OpsTodayView } from "@/components/app/today/ops-today";
import { SponsorDashboard } from "@/components/sponsor/sponsor-dashboard";
import { sponsorStudentsFixture } from "@/lib/sponsor/fixtures";
import { opsFixture, studentFixture, teacherFixture } from "@/lib/today/fixtures";
import { VIEW_LABELS, type AppView } from "@/lib/app/nav";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Today (design preview) | The Global Awakening" };

/* DESIGN PREVIEW with sample data (lib/today/fixtures.ts), for reviewing the
 * Today screens without real accounts. Served in development, and in
 * production only to the Super Admin. Reads no student data.
 *   ?as=student|teacher|sponsor|super_admin|manager|community_lead
 *   &state=loading   the skeleton for that view
 *   &state=empty     the designed empty states
 *   &theme=light|dark pin the theme
 *   &only=1           the viewer holds only this view (a real student: launch gates apply) */

const VIEWS = Object.keys(VIEW_LABELS) as AppView[];

export default async function TodayPreviewPage({ searchParams }: { searchParams: Promise<{ as?: string; state?: string; theme?: string; only?: string }> }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const params = await searchParams;
  const view = VIEWS.find((item) => item === params.as) ?? "student";
  const state = params.state === "loading" || params.state === "empty" ? params.state : "full";
  const clock = classroomClock("Europe/London");
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: clock.timeZone }).format(now);
  const empty = state === "empty";
  // &only=1: the viewer holds just this view, as a real student or sponsor would (launch gates apply).
  const only = params.only === "1";

  let content: React.ReactNode;
  if (state === "loading") content = <TodaySkeleton view={view} />;
  else if (view === "student") {
    const data = studentFixture(now, clock);
    content = (
      <StudentTodayView
        date={date}
        data={empty ? { ...data, nextClass: null, todayTask: null, continueItem: null, tasks: { submitted: 0, total: 0 }, course: { ...data.course, classesDone: 0, classesTotal: 0, nextUp: null, newActivity: 0 } } : data}
      />
    );
  } else if (view === "teacher") {
    const data = teacherFixture(now, clock);
    content = <TeacherTodayView date={date} data={empty ? { ...data, classesToday: [], recentSubmissions: 0, unreadMessages: 0 } : data} review={featureOpen("review", ["teacher"])} />;
  } else if (view === "sponsor") {
    content = <SponsorDashboard firstName="Khadijah" students={empty ? [] : sponsorStudentsFixture(now)} basePath="/preview/majlis/sponsor" />;
  } else {
    const data = opsFixture(now, clock, VIEW_LABELS[view]);
    content = (
      <OpsTodayView
        date={date}
        data={empty ? { ...data, classesToday: [], recentRegistrations: data.recentRegistrations && [], counts: { total: 0, paid: 0, pending: 0, needsReview: 0 } } : data}
      />
    );
  }

  return (
    <AppShell
      viewer={only ? { name: "Maryam Siddiqui", email: "", views: [view], defaultView: view, earnings: false } : { name: "Preview account", email: "", views: VIEWS, defaultView: "student", earnings: true }}
      activeId="today"
      base="/preview/today"
      forcedView={view}
    >
      <PreviewTheme theme={params.theme === "light" || params.theme === "dark" ? params.theme : null} />
      <p role="note" className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-muted px-4 py-1.5 text-sm font-semibold text-muted-foreground">
        Design preview · sample data · {VIEW_LABELS[view]}
        {state !== "full" && ` · ${state}`}
      </p>
      {content}
    </AppShell>
  );
}
