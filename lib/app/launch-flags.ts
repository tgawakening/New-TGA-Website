import { STAFF_VIEWS, type AppView, type NavItem } from "@/lib/app/nav";

/* Launch flags: which not-yet-ready features each viewer sees.
 *
 * For the launch, students get a focused product: their classes, recordings,
 * tasks and live sessions. The Majlis, Members and the sponsor area show a
 * "Coming soon" state instead, as do Messages and, for teachers, Review.
 *
 * Who gets a feature before it launches is decided here, per feature, and the
 * same rule applies to every role (see PRELAUNCH_AUDIENCE):
 *   - "nobody": Messages is not launched yet for anyone. Every role, Super
 *     Admin and Managers included, sees Coming soon until it is opened.
 *   - "staff": The Majlis and Members are not launched yet, so only the team
 *     (Super Admin, Manager, Community Lead), who set up and moderate them,
 *     get the real thing. Teachers see Coming soon, like students.
 *   - "reviewers": Review stays live for Super Admin and Managers, who still
 *     review students' work; teachers see Coming soon.
 *   - "teachers": Earnings is live for teachers and the Super Admin. The page
 *     itself still decides server-side who may read figures (the Super Admin
 *     and teachers marked as revenue partners, each teacher only for their
 *     own cohorts: services/teacher-earnings.service.ts).
 *   - "team": the sponsor area is already in use by teachers and staff, so
 *     only students and sponsors see Coming soon.
 *
 * This is presentation only. It hides doors in the nav and puts a Coming-soon
 * page in front of these routes; it changes no permission, API route or server
 * check (each feature keeps its own access rules underneath).
 *
 * To open a feature to students, list it in NEXT_PUBLIC_TGA_OPEN_FEATURES,
 * comma-separated (read at build time, so redeploy after changing it):
 *   NEXT_PUBLIC_TGA_OPEN_FEATURES=majlis,members,sponsor,messages,review,earnings   (or "all") */

export type GatedFeature = "majlis" | "members" | "sponsor" | "messages" | "review" | "earnings";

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
  review: {
    title: "Review",
    summary: "One place to check students' handed-in work, mark it against a rubric and return feedback.",
  },
  earnings: {
    title: "Earnings",
    summary: "Your agreed share of the course, with any advances, month by month.",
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

/** Holds a view that reviews students' work (Super Admin or Manager). */
export function isReviewerViewer(views: readonly AppView[]) {
  return views.some((view) => view === "super_admin" || view === "manager");
}

type Audience = "nobody" | "staff" | "reviewers" | "teachers" | "team";

/** Who gets each feature before it is opened with NEXT_PUBLIC_TGA_OPEN_FEATURES. */
export const PRELAUNCH_AUDIENCE: Record<GatedFeature, Audience> = {
  majlis: "staff",
  members: "staff",
  messages: "nobody",
  review: "reviewers",
  earnings: "teachers",
  sponsor: "team",
};

const AUDIENCE_HAS: Record<Audience, (views: readonly AppView[]) => boolean> = {
  nobody: () => false,
  staff: isStaffViewer,
  reviewers: isReviewerViewer,
  teachers: (views) => views.includes("teacher") || views.includes("super_admin"),
  team: (views) => !isLearnerOnly(views),
};

/** Whether this viewer gets the real feature (true) or the Coming-soon state (false). */
export function featureOpen(feature: GatedFeature, views: readonly AppView[]) {
  if (OPEN.has("all") || OPEN.has(feature)) return true;
  return AUDIENCE_HAS[PRELAUNCH_AUDIENCE[feature]](views);
}

const GATE_BY_NAV_ID: Partial<Record<string, GatedFeature>> = { majlis: "majlis", members: "members", sponsor: "sponsor", messages: "messages", review: "review", earnings: "earnings" };

/** Marks nav items this viewer cannot use yet as `soon` (no badge, never a
 * primary tab) and moves them to the end, where the shell lists them apart. */
export function applyLaunchGates(items: NavItem[], views: readonly AppView[]): NavItem[] {
  const marked = items.map((item) => {
    const feature = GATE_BY_NAV_ID[item.id];
    return feature && !featureOpen(feature, views) ? { ...item, soon: true, primary: false, badge: undefined } : item;
  });
  return [...marked.filter((item) => !item.soon), ...marked.filter((item) => item.soon)];
}
