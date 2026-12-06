import "server-only";
import { resolveTodayViewer } from "@/lib/today/viewer";
import type { AppView } from "@/lib/app/nav";

/** The AppShell viewer for classwork pages, and which view to show them in. */
export async function classworkShell(kind: "student" | "staff") {
  const viewer = await resolveTodayViewer();
  if (!viewer) return null;
  const view: AppView | undefined =
    kind === "student" ? (viewer.views.includes("student") ? "student" : undefined) : viewer.views.find((v) => v !== "student" && v !== "sponsor");
  if (!view) return null;
  return { viewer: { name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings, viewLabels: viewer.viewLabels }, view, firstName: viewer.firstName, userId: viewer.userId };
}
