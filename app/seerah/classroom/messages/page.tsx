import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { getSirahStudentAccess } from "@/services/sirah-classroom.service";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { lmsContentAvailable } from "@/lib/lms/content";
import { unreadCount } from "@/lib/lms/notifications";
import { INBOX_PATH } from "@/lib/lms/student-phase5";
import { ClassroomHeader } from "@/components/indigo/classroom/parts";
import { MessagesApp } from "@/components/messaging/messages-app";
import { loadMessagingWorkspace } from "@/components/messaging/workspace-data";
import s from "@/components/indigo/classroom/classroom.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `Messages | ${SIRAH_TITLE}`, robots: { index: false, follow: false } };

/** Student messages: signed in and paid + active in a cohort, like the classroom. */
export default async function StudentMessagesPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { user } = await getSirahStudentAccess();
  if (!user) redirect("/login");
  const ready = await lmsContentAvailable();
  const access = ready ? await sirahStudentCohortAccess(user.id) : null;
  if (!access?.allowed) redirect("/dashboard");
  const data = await loadMessagingWorkspace();
  if (!data) redirect("/dashboard");
  if (data.viewer.isStaff) redirect("/seerah/classroom/teaching/messages");
  const unread = await unreadCount(user.id);
  return (
    <div className={s.page}>
      <ClassroomHeader home="/seerah/classroom" week={null} percent={null} back={{ href: "/seerah/classroom", label: "Classroom" }} inbox={{ href: INBOX_PATH, unread }} student={{ active: "messages" }} />
      <main className={s.wrap} style={{ paddingTop: 20, paddingBottom: 28 }}>
        <MessagesApp data={data} workspaceLabel="Sīrah classroom · Beyond Chronology" progressBase={null} initialConversation={(await searchParams).c ?? null} />
      </main>
    </div>
  );
}
