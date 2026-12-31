/* The app's navigation model: plain, serialisable data (icon keys, not
 * components), read by both the desktop sidebar and the mobile tab bar, and
 * shaped so a future native app can consume the same list.
 *
 * Visibility here mirrors the existing server-side permission flags so people
 * are not shown doors they cannot open. It is a convenience only: every
 * destination still runs its own access check on the server. */

export type AppView = "student" | "teacher" | "sponsor" | "super_admin" | "manager" | "community_lead";

export const STAFF_VIEWS: readonly AppView[] = ["super_admin", "manager", "community_lead"];
export const isStaffView = (view: AppView) => STAFF_VIEWS.includes(view);

export const VIEW_LABELS: Record<AppView, string> = {
  student: "Student",
  teacher: "Teacher",
  sponsor: "Sponsor",
  super_admin: "Super Admin",
  manager: "Manager",
  community_lead: "Community Lead",
};

/** Per-viewer label overrides. A delegated Admin holds the super_admin view
 * but must never be shown as "Super Admin": their viewer carries
 * { super_admin: "Admin" }. */
export type ViewLabels = Partial<Record<AppView, string>>;
export const viewLabel = (view: AppView, labels?: ViewLabels) => labels?.[view] ?? VIEW_LABELS[view];

export type NavIcon =
  | "today"
  | "classroom"
  | "live"
  | "notes"
  | "majlis"
  | "notifications"
  | "messages"
  | "account"
  | "sessions"
  | "progress"
  | "review"
  | "earnings"
  | "overview"
  | "students"
  | "payments"
  | "resources"
  | "access"
  | "sponsor"
  | "members"
  | "moderation"
  | "sponsors";

export type NavItem = {
  id: string;
  label: string;
  /** A shorter label for the mobile tab bar, when `label` is long. */
  short?: string;
  /** Plain-English line under the warm label. */
  subtitle: string;
  href: string;
  icon: NavIcon;
  /** One of the (at most four) tabs on the mobile bar; the rest go under More. */
  primary?: boolean;
  /** An unread or attention count, when one is known. */
  badge?: number;
  /** Not open to this viewer yet (lib/app/launch-flags): listed apart, opens a Coming-soon page. */
  soon?: boolean;
};

export type NavFlags = {
  /** Teacher earnings page (revenue partners only, decided server-side). */
  earnings?: boolean;
};

/** A student's "My account": the account page opened on Payments &
 * subscription (its other sections, Overview and My course, are tabs there),
 * not the Overview, which repeats Today. */
export const STUDENT_ACCOUNT_HREF = "/dashboard#payments";

/** A teacher's "My account": the account page, not the student dashboard. */
export const TEACHER_ACCOUNT_HREF = "/account/profile";

/** The longest account name the account page accepts. */
export const ACCOUNT_NAME_MAX = 120;

export const todayHref = (view: AppView, defaultView: AppView, base = "/today") => (view === defaultView ? base : `${base}?as=${view}`);

const members: NavItem = { id: "members", label: "Members", subtitle: "Find people by field and interest", href: "/members", icon: "members" };

const majlis = (href: string): NavItem => ({
  id: "majlis",
  label: "The Majlis",
  subtitle: "Your circles and conversations",
  href,
  icon: "majlis",
  primary: true,
});

export function navFor(view: AppView, defaultView: AppView, flags: NavFlags = {}, base = "/today"): NavItem[] {
  const today: NavItem = {
    id: "today",
    label: "Today",
    subtitle: "What matters right now",
    href: todayHref(view, defaultView, base),
    icon: "today",
    primary: true,
  };

  switch (view) {
    case "student":
      return [
        today,
        { id: "live", label: "Classes", subtitle: "Live sessions, recordings and tasks", href: "/classes", icon: "live", primary: true },
        { id: "notes", label: "My notes", subtitle: "Your notes from every class", href: "/notes", icon: "notes" },
        { id: "classroom", label: "Classroom", subtitle: "Course notes, notices and resources", href: "/seerah/classroom", icon: "classroom", primary: true },
        majlis("/majlis"),
        { id: "messages", label: "Messages", subtitle: "Write to your teachers", href: "/seerah/classroom/messages", icon: "messages" },
        members,
        { id: "notifications", label: "Updates", subtitle: "News from your teachers", href: "/seerah/classroom/notifications", icon: "notifications" },
        { id: "account", label: "My account", subtitle: "Profile, payments and subscription", href: STUDENT_ACCOUNT_HREF, icon: "account" },
      ];
    case "teacher":
      return [
        today,
        { id: "live", label: "Live Classes", subtitle: "Your sessions, start and schedule", href: "/seerah/classroom/teaching", icon: "live", primary: true },
        { id: "review", label: "Review", subtitle: "Check and return students' work", href: "/review", icon: "review", primary: true },
        { id: "progress", label: "Student progress", short: "Progress", subtitle: "Tasks and submissions", href: "/seerah/classroom/teaching/progress", icon: "progress" },
        { id: "messages", label: "Messages", subtitle: "Your students' questions", href: "/seerah/classroom/teaching/messages", icon: "messages" },
        majlis("/majlis"),
        members,
        ...(flags.earnings
          ? [{ id: "earnings", label: "Earnings", subtitle: "The course's monthly figures", href: "/seerah/classroom/teaching/revenue", icon: "earnings" as const }]
          : []),
        // The teacher account page (name, email, role), never the student dashboard.
        { id: "account", label: "My account", subtitle: "Your name and sign-in", href: TEACHER_ACCOUNT_HREF, icon: "account" },
      ];
    case "sponsor":
      return [
        today,
        { id: "sponsor", label: "Your students", short: "Students", subtitle: "Progress and returned feedback", href: "/sponsor", icon: "sponsor", primary: true },
        { id: "account", label: "My account", subtitle: "Profile and sign-in", href: "/dashboard", icon: "account", primary: true },
      ];
    default: {
      // Mirrors components/sirah/admin-shell.tsx visibility rules.
      const lead = view === "community_lead";
      const items: (NavItem | false)[] = [
        today,
        { id: "overview", label: "Overview", subtitle: "Registrations at a glance", href: "/admin/sirah/overview", icon: "overview", primary: lead },
        // Community Leads do not review classwork (taskAdminRole: Super Admin and Manager only).
        !lead && { id: "review", label: "Review", subtitle: "Students' work across every class", href: "/review", icon: "review", primary: true },
        !lead && { id: "students", label: "Students", subtitle: "Records and enrolments", href: "/admin/sirah", icon: "students" },
        !lead && { id: "payments", label: "Payments", subtitle: "Receipts and reviews", href: "/admin/sirah/payments", icon: "payments" },
        !lead && { id: "partners", label: "Partners", subtitle: "Referral partners and their students", href: "/admin/sirah/partners", icon: "students" },
        { id: "live", label: "Live Classes", subtitle: "Sessions and recordings", href: "/admin/sirah/classroom/live", icon: "live", primary: true },
        { id: "resources", label: "Resources and notices", short: "Resources", subtitle: "What students can see", href: "/admin/sirah/classroom/content", icon: "resources" },
        !lead && { id: "progress", label: "Student progress", subtitle: "Tasks and submissions", href: "/admin/sirah/progress", icon: "progress" },
        majlis("/majlis"),
        { id: "moderation", label: "Moderation", subtitle: "Reports from the Majlis", href: "/moderation", icon: "moderation" },
        !lead && { id: "sponsors", label: "Sponsors", subtitle: "Sponsors and their students", href: "/sponsors", icon: "sponsors" },
        view === "super_admin" && { id: "access", label: "Access and roles", subtitle: "Who can do what", href: "/admin/sirah/access", icon: "access" },
      ];
      return items.filter((item): item is NavItem => Boolean(item));
    }
  }
}
