import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { AppShell } from "@/components/app/app-shell";
import { PreviewTheme } from "@/components/app/preview-theme";
import { ClassroomOverview } from "@/components/indigo/classroom/classroom-overview";
import { UpdatesList } from "@/components/indigo/classroom/updates-list";
import { PageOpening } from "@/components/indigo/classroom/parts";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { FilePreviewHost } from "@/components/files/file-preview-host";
import StudentDashboard from "@/components/dashboard/student-dashboard";
import { accountFixture, classroomFixture, inboxFixture, messageThreadFixture, messagingFixture } from "@/lib/classroom/fixtures";
import s from "@/components/indigo/classroom/classroom.module.css";
import { MessagesPreview } from "./messages-preview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Classroom (design preview) | The Global Awakening" };

/* DESIGN PREVIEW with sample data (lib/classroom/fixtures.ts): the classroom
 * pages that moved into the AppShell, for review and screenshots without real
 * accounts. Served in development, and in production only to the Super Admin.
 * Reads no student data; every form here is inert.
 *   ?page=home|updates|messages|account   &state=live|empty   &theme=light|dark */

const PAGES = { home: "classroom", updates: "notifications", messages: "messages", account: "account" } as const;
type Page = keyof typeof PAGES;

async function inert() {
  "use server";
}

export default async function ClassroomPreviewPage({ searchParams }: { searchParams: Promise<{ page?: string; state?: string; theme?: string }> }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const params = await searchParams;
  const page: Page = params.page && params.page in PAGES ? (params.page as Page) : "home";
  const state = params.state === "live" || params.state === "empty" ? params.state : "full";
  const now = new Date();
  const clock = classroomClock("Europe/London");

  let content: React.ReactNode;
  if (page === "home") {
    const f = classroomFixture(now, state);
    content = (
      <ClassroomOverview base="/preview/classroom" data={f.data} completedIds={f.completedIds} timezone="Europe/London" now={now} live={f.live} phase5={f.phase5} recordings={f.recordings} tasks={f.tasks} />
    );
  } else if (page === "updates") {
    const items = state === "empty" ? [] : inboxFixture(now);
    content = <UpdatesList items={items} unread={items.filter((item) => !item.readAt).length} clock={clock} actions={{ markAll: inert, markOne: inert, open: inert }} />;
  } else if (page === "messages") {
    content = (
      <div className={s.page}>
        <PageOpening eyebrow="Sīrah classroom" title="Messages" lede="Private conversations with your teachers." />
        <MessagesPreview data={messagingFixture()} thread={messageThreadFixture() as never} />
      </div>
    );
  } else {
    content = <StudentDashboard {...accountFixture(now)} />;
  }

  return (
    <AppShell
      viewer={{ name: "Amina Rahman", email: "amina@example.test", views: ["student"], defaultView: "student", earnings: false }}
      activeId={PAGES[page]}
      base="/preview/today"
      forcedView="student"
      badges={{ notifications: 2 }}
    >
      <PreviewTheme theme={params.theme === "light" || params.theme === "dark" ? params.theme : null} />
      <FilePreviewHost />
      {content}
    </AppShell>
  );
}
