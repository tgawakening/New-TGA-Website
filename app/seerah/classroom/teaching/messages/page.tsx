import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { loadShell, ShellPage, TEACHER_FIRST } from "@/components/app/shell-page";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { PageOpening } from "@/components/indigo/classroom/parts";
import { MessagesApp } from "@/components/messaging/messages-app";
import { loadMessagingWorkspace } from "@/components/messaging/workspace-data";
import c from "@/components/indigo/classroom/classroom.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Messages | ${SIRAH_TITLE}`, robots: { index: false, follow: false } };

/** Teacher messages: only for a signed-in user assigned to a cohort as host. */
export default async function TeacherMessagesPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  if (!await getSessionIdentity()) redirect("/login");
  // Launch gate (lib/app/launch-flags): Messages is Coming soon for every role
  // (Super Admin and Managers included) until launch, and nothing is loaded.
  // The messaging API keeps its own access checks underneath.
  const shell = await loadShell(TEACHER_FIRST);
  if (!shell || !featureOpen("messages", shell.viewer.views)) {
    return (
      <ShellPage activeId="messages" shell={shell}>
        <ComingSoon feature="messages" view="teacher" />
      </ShellPage>
    );
  }
  const data = await loadMessagingWorkspace();
  if (!data || data.viewer.role !== "TEACHER") notFound();
  return (
    <ShellPage activeId="messages" shell={shell}>
      <div className={c.page}>
        <PageOpening eyebrow="Sīrah teaching" title="Messages" lede="Your students' questions, one conversation each." />
        <MessagesApp data={data} workspaceLabel="Sīrah teaching · Beyond Chronology" progressBase="/seerah/classroom/teaching/progress" initialConversation={(await searchParams).c ?? null} />
      </div>
    </ShellPage>
  );
}
