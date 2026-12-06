import "server-only";
import type { ReactNode } from "react";
import { AppShell, type ShellViewer } from "@/components/app/app-shell";
import { resolveTodayViewer } from "@/lib/today/viewer";
import type { AppView } from "@/lib/app/nav";
import { lmsContentAvailable } from "@/lib/lms/content";
import { unreadCount } from "@/lib/lms/notifications";

/* The AppShell for routes that live outside the (app) group (the classroom,
 * the teaching pages and the account dashboard). Presentation only: each page
 * runs its own access check and redirect first, then awaits loadShell() and
 * renders <ShellPage>. Every destination in the nav keeps its own check. */

export type ShellData = { viewer: ShellViewer; view: AppView; badges?: Record<string, number> } | null;

/** The viewer, the view to show the page in (the first of `prefer` they
 * hold, else their default) and the unread count the old classroom bell
 * showed, now on the Updates nav item. */
export async function loadShell(prefer: AppView[]): Promise<ShellData> {
  const viewer = await resolveTodayViewer();
  if (!viewer) return null;
  const view = prefer.find((item) => viewer.views.includes(item)) ?? viewer.defaultView;
  const updates = view === "student" && viewer.userId && (await lmsContentAvailable()) ? await unreadCount(viewer.userId) : 0;
  return {
    viewer: { name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings, viewLabels: viewer.viewLabels },
    view,
    badges: updates ? { notifications: updates } : undefined,
  };
}

/** With no resolvable viewer the content still renders, in the app's tokens. */
export function ShellPage({ shell, activeId, layout, children }: { shell: ShellData; activeId: string; layout?: "page" | "chat"; children: ReactNode }) {
  if (!shell) {
    return (
      <div data-ui="app" className="min-h-dvh bg-background font-ui text-foreground antialiased">
        <main id="main" className="mx-auto w-full max-w-[72rem] px-5 pt-8 pb-24 sm:px-8 lg:px-14 lg:pt-14">
          {children}
        </main>
      </div>
    );
  }
  return (
    <AppShell viewer={shell.viewer} activeId={activeId} forcedView={shell.view} layout={layout} badges={shell.badges}>
      {children}
    </AppShell>
  );
}

export const STUDENT_FIRST: AppView[] = ["student", "teacher", "sponsor", "super_admin", "manager", "community_lead"];
export const TEACHER_FIRST: AppView[] = ["teacher", "super_admin", "manager", "community_lead", "student"];
