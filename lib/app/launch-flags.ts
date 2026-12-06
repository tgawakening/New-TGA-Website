import { STAFF_VIEWS, type AppView, type NavItem } from "@/lib/app/nav";

/* Launch flags: which not-yet-ready features each viewer sees.
 *
 * For the launch, students get a focused product: their classes, recordings,
 * tasks and live sessions. The Majlis, Members and the sponsor area show a
 * "Coming soon" state instead, as do Messages.
 *
 * Who gets a feature before it launches is decided here, per feature, and the
 * same rule applies to every role (see PRELAUNCH_AUDIENCE):
 *   - "staff": The Majlis and Members are not launched yet, so only the team
 *     (Super Admin, Manager, Community Lead), who set up and moderate them,
 *     get the real thing. Teachers see Coming soon, like students.
 *   - "team": Messages and the sponsor area are already in use by teachers
 *     and staff (Messages is the teachers' inbox), so only students and
 *     sponsors see Coming soon.
 *
 * This is presentation only. It hides doors in the nav and puts a Coming-soon
 * page in front of these routes; it changes no permission, API route or server
 * check (each feature keeps its own access rules underneath).
 *
 * To open a feature to students, list it in NEXT_PUBLIC_TGA_OPEN_FEATURES,
 * comma-separated (read at build time, so redeploy after changing it):
 *   NEXT_PUBLIC_TGA_OPEN_FEATURES=majlis,members,sponsor,messages   (or "all") */

export type GatedFeature = "majlis" | "members" | "sponsor" | "messages";

export const GATED_FEATURES: Record<GatedFeature, { title: string; summary: string }> = {
  majlis: {
    title: "The Majlis",
    summary: "A calm place to talk with your cohort and teachers between classes: class circles, questions and reflections.",
  },
  members: {
    title: "Members",
    summary: "A directory of fellow students and teachers, so you can find people who share your field and interests.",
  },
  messages: {
    title: "Messages",
    summary: "Private conversations with your teachers, for questions that belong between you and them.",
  },
  sponsor: {
    title: "Sponsorship",
    summary: "A view for sponsors to follow the progress of the students they support, and the feedback teachers return.",
  },
};

const OPEN = new Set(
  (process.env.NEXT_PUBLIC_TGA_OPEN_FEATURES ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean),
);

/** Students and sponsors only: anyone holding a staff or teacher view is not. */
export function isLearnerOnly(views: readonly AppView[]) {
  return views.every((view) => view === "student" || view === "sponsor");
}

/** Holds a team view (Super Admin, Manager or Community Lead). */
export function isStaffViewer(views: readonly AppView[]) {
  return views.some((view) => STAFF_VIEWS.includes(view));
}

/** Who gets each feature before it is opened with NEXT_PUBLIC_TGA_OPEN_FEATURES. */
export const PRELAUNCH_AUDIENCE: Record<GatedFeature, "staff" | "team"> = {
  majlis: "staff",
  members: "staff",
  messages: "team",
  sponsor: "team",
};

/** Whether this viewer gets the real feature (true) or the Coming-soon state (false). */
export function featureOpen(feature: GatedFeature, views: readonly AppView[]) {
  if (OPEN.has("all") || OPEN.has(feature)) return true;
  return PRELAUNCH_AUDIENCE[feature] === "staff" ? isStaffViewer(views) : !isLearnerOnly(views);
}

const GATE_BY_NAV_ID: Partial<Record<string, GatedFeature>> = { majlis: "majlis", members: "members", sponsor: "sponsor", messages: "messages" };

/** Marks nav items this viewer cannot use yet as `soon` (no badge, never a
 * primary tab) and moves them to the end, where the shell lists them apart. */
export function applyLaunchGates(items: NavItem[], views: readonly AppView[]): NavItem[] {
  const marked = items.map((item) => {
    const feature = GATE_BY_NAV_ID[item.id];
    return feature && !featureOpen(feature, views) ? { ...item, soon: true, primary: false, badge: undefined } : item;
  });
  return [...marked.filter((item) => !item.soon), ...marked.filter((item) => item.soon)];
}
