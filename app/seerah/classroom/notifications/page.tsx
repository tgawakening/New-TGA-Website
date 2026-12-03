import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { getSirahStudentAccess } from "@/services/sirah-classroom.service";
import { sirahStudentCohortAccess } from "@/lib/lms/access";
import { lmsContentAvailable } from "@/lib/lms/content";
import { studentInbox, unreadCount } from "@/lib/lms/notifications";
import { viewerTimeZone } from "@/lib/time/viewer-zone.server";
import { classroomClock } from "@/components/indigo/classroom/clock";
import { loadShell, ShellPage, STUDENT_FIRST } from "@/components/app/shell-page";
import { UpdatesList } from "@/components/indigo/classroom/updates-list";
import { markAllNotificationsRead, markNotificationRead, openNotification } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `Notifications | ${SIRAH_TITLE}`,
  robots: { index: false, follow: false },
};

/** The student's in-app inbox: newest first, unread marked, mark one or all
 * read. Gated like the classroom: signed in and paid + active in a cohort. */
export default async function NotificationsPage() {
  const { user } = await getSirahStudentAccess();
  if (!user) redirect("/login");
  const now = new Date();
  const ready = await lmsContentAvailable();
  const access = ready ? await sirahStudentCohortAccess(user.id, now) : null;
  if (!access?.allowed) redirect("/dashboard");

  const clock = classroomClock((await viewerTimeZone()) ?? user.studentProfile?.timezone);
  const [items, unread] = await Promise.all([studentInbox(user.id), unreadCount(user.id)]);

  return (
    <ShellPage activeId="notifications" shell={await loadShell(STUDENT_FIRST)}>
      <UpdatesList
        items={items}
        unread={unread}
        clock={clock}
        actions={{ markAll: markAllNotificationsRead, markOne: markNotificationRead, open: openNotification }}
      />
    </ShellPage>
  );
}
