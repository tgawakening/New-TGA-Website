import "server-only";
import { resolveTodayViewer } from "@/lib/today/viewer";
import type { AppView } from "@/lib/app/nav";

/** The AppShell viewer for Majlis, member and sponsor pages, and which of
 * their views to show the page in (the first of `prefer` they hold). */
export async function appShellFor(prefer: AppView[]) {
  const viewer = await resolveTodayViewer();
  if (!viewer) return null;
  const view = prefer.find((v) => viewer.views.includes(v)) ?? null;
  if (!view) return null;
  return { viewer: { name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings, viewLabels: viewer.viewLabels }, view, userId: viewer.userId };
}

export const MEMBER_VIEWS: AppView[] = ["super_admin", "manager", "community_lead", "teacher", "student"];
