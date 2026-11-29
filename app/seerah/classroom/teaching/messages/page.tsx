import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { ClassroomHeader } from "@/components/indigo/classroom/parts";
import { MessagesApp } from "@/components/messaging/messages-app";
import { loadMessagingWorkspace } from "@/components/messaging/workspace-data";
import c from "@/components/indigo/classroom/classroom.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Messages | ${SIRAH_TITLE}`, robots: { index: false, follow: false } };

/** Teacher messages: only for a signed-in user assigned to a cohort as host. */
export default async function TeacherMessagesPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  if (!await getSessionIdentity()) redirect("/login");
  const data = await loadMessagingWorkspace();
  if (!data || data.viewer.role !== "TEACHER") notFound();
  return (
    <div className={c.page}>
      <ClassroomHeader home="/seerah/classroom/teaching" week={null} percent={null} back={{ href: "/seerah/classroom/teaching", label: "Teaching" }} />
      <main className={c.wrap} style={{ paddingTop: 20, paddingBottom: 28 }}>
        <MessagesApp data={data} workspaceLabel="Sīrah teaching · Beyond Chronology" progressBase="/seerah/classroom/teaching/progress" initialConversation={(await searchParams).c ?? null} />
      </main>
    </div>
  );
}
