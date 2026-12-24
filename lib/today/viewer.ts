import "server-only";
import { getSessionIdentity } from "@/lib/auth/session";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS, type SirahWorkspaceRole } from "@/lib/auth/sirah-workspace";
import { getCurrentAdmin } from "@/lib/auth/admin-session";
import { hostsForIdentity, lmsSessionsAvailable } from "@/lib/lms/schedule";
import { teacherEarningsAccess } from "@/services/teacher-earnings.service";
import { isSponsor } from "@/lib/sponsor/policy";
import type { AppView, ViewLabels } from "@/lib/app/nav";
import type { ShellViewer } from "@/components/app/app-shell";
import { studentPartnerName } from "@/lib/sirah/student-partner";

/* Who is looking at /today, and which views they may switch between.
 * Built only from the existing, server-side access rules (no new roles):
 *   Super Admin / Manager / Community Lead  -> getSirahWorkspaceAccess()
 *   Teacher -> an ACTIVE ZoomHost with this account's email (hostsForIdentity)
 *   Student -> any other signed-in account (data is gated by the paid + active rule);
 *              not added for a teacher who holds no staff view
 *   Sponsor -> an active SPONSOR RoleGrant (lib/sponsor/policy)
 * The `as` query parameter only ever selects from this server-built list. */

const STAFF_VIEW: Record<SirahWorkspaceRole, AppView> = {
  SUPER_ADMIN: "super_admin",
  MANAGER: "manager",
  COMMUNITY_LEAD: "community_lead",
};

export type TodayViewer = {
  name: string;
  firstName: string;
  email: string;
  userId: string | null;
  staffRole: SirahWorkspaceRole | null;
  /** The staff role as shown: "Admin" for a delegated Admin, never "Super Admin". */
  staffLabel: string | null;
  /** View label overrides for this viewer (an Admin's super_admin view reads "Admin", a Review Lead's manager view their own role). */
  viewLabels: ViewLabels;
  views: AppView[];
  defaultView: AppView;
  earnings: boolean;
  /** Referral partner of a student's newest Sīrah order (display only); null otherwise. */
  partner: string | null;
};

export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name;

export async function resolveTodayViewer(): Promise<TodayViewer | null> {
  const [identity, admin, access] = await Promise.all([getSessionIdentity(), getCurrentAdmin(), getSirahWorkspaceAccess()]);
  if (!identity && !admin) return null;

  const views: AppView[] = [];
  if (access) views.push(STAFF_VIEW[access.role]);

  let teacher = false;
  if (identity && (await lmsSessionsAvailable())) teacher = (await hostsForIdentity(identity)).length > 0;
  if (teacher) views.push("teacher");

  if (identity && (await isSponsor(identity.id))) views.push("sponsor");
  // A plain teacher views as teacher only: no "student" view just because the
  // account was registered with the student role (a stray or cancelled order
  // must not put them in the student dashboard). Staff keep it for preview.
  if (identity && identity.role === "STUDENT" && (!teacher || access)) views.push("student");
  // A signed-in account with no other view still gets a home (the student
  // view explains that the classroom opens once enrolment is confirmed).
  if (!views.length && identity) views.push("student");
  if (!views.length) return null;

  const name = identity?.fullName?.trim() || (access?.superAdmin ? "Super Admin" : "there");
  const staffLabel = access ? STAFF_ACTOR_LABELS[access.actor.role] : null;
  const viewLabels: ViewLabels = access?.actor.role === "ADMIN" ? { super_admin: STAFF_ACTOR_LABELS.ADMIN } : access?.actor.role === "REVIEW_LEAD" ? { manager: STAFF_ACTOR_LABELS.REVIEW_LEAD } : {};
  const earnings = teacher ? (await teacherEarningsAccess(identity)).allowed : false;
  const partner = identity && views.includes("student") ? await studentPartnerName(identity.id) : null;

  return {
    name,
    firstName: firstNameOf(name),
    email: identity?.email ?? admin?.email ?? "",
    userId: identity?.id ?? null,
    staffRole: access?.role ?? null,
    staffLabel,
    viewLabels,
    views,
    defaultView: views[0],
    earnings,
    partner,
  };
}

/** What the AppShell needs from the viewer (sidebar, account menu). */
export function shellViewerOf(viewer: TodayViewer): ShellViewer {
  return { name: viewer.name, email: viewer.email, views: viewer.views, defaultView: viewer.defaultView, earnings: viewer.earnings, viewLabels: viewer.viewLabels, partner: viewer.partner };
}

export function pickView(viewer: TodayViewer, requested: string | string[] | undefined): AppView {
  const value = Array.isArray(requested) ? requested[0] : requested;
  return viewer.views.find((view) => view === value) ?? viewer.defaultView;
}
