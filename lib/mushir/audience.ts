import type { AppView } from "@/lib/app/nav";
import { featureOpen } from "@/lib/app/launch-flags";
import type { MushirAudience, MushirDoc } from "./types";

/* Which help a viewer may receive. The views come only from the server
 * (lib/today/viewer resolveTodayViewer), never from the client. A person
 * holding several views (a Super Admin who is also a student) gets the union. */

export function audiencesFor(views: readonly AppView[]): Set<MushirAudience> {
  const out = new Set<MushirAudience>(["everyone"]);
  for (const view of views) {
    if (view === "student") out.add("student");
    if (view === "teacher") out.add("teacher");
    if (view === "sponsor") out.add("sponsor");
    if (view === "super_admin" || view === "manager" || view === "community_lead") out.add("staff");
    if (view === "super_admin" || view === "manager") out.add("staff-manager");
    if (view === "super_admin") out.add("super-admin");
  }
  return out;
}

/** A doc is visible when it serves one of the viewer's audiences and its
 * launch-gate condition (if any) matches what this viewer actually sees. */
export function docVisible(doc: MushirDoc, audiences: ReadonlySet<MushirAudience>, views: readonly AppView[]): boolean {
  if (!doc.audiences.some((a) => audiences.has(a))) return false;
  if (doc.requiresFeature && !featureOpen(doc.requiresFeature, views)) return false;
  if (doc.unlessFeature && featureOpen(doc.unlessFeature, views)) return false;
  return true;
}

export function visibleDocs(docs: readonly MushirDoc[], views: readonly AppView[]): MushirDoc[] {
  const audiences = audiencesFor(views);
  return docs.filter((doc) => docVisible(doc, audiences, views));
}

/** A guest (not signed in) sees only the public guest docs, and nothing else:
 * no role, no launch gate, no data. Signed-in viewers never get these
 * (audiencesFor never adds "guest"). */
export function guestDocs(docs: readonly MushirDoc[]): MushirDoc[] {
  return docs.filter((doc) => doc.audiences.includes("guest"));
}
