/* Serialisable shapes the Today screens render. Server loaders (lib/today/*)
 * produce them from existing data; the design preview fills them from
 * lib/today/fixtures.ts. Dates travel as ISO strings plus preformatted labels
 * in the viewer's own time zone. */

import type { StudentFee } from "./fees";
import type { AccessPaused } from "@/lib/sirah/access-paused";

export type ClassPhase = "upcoming" | "live" | "past" | "cancelled";

export type ClassItem = {
  id: string;
  title: string;
  startsAt: string;
  phase: ClassPhase;
  /** e.g. "Thursday 4 December, 6:00 pm" */
  when: string;
  /** e.g. "6:00 pm" */
  time: string;
  durationMin: number;
  /** Where the primary action goes (join for students, the portal for staff). */
  href: string;
  /** True when the student join window is open. */
  joinable?: boolean;
  /** Staff only: which cohort the class belongs to. */
  cohort?: string;
};

/** Reviewed / Needs another try are in the design system for when task review
 * is modelled; today's data can only say whether a submission exists. */
export type TaskStatus = "not_started" | "submitted" | "reviewed" | "needs_another_try";

export type TaskItem = {
  id: string;
  title: string;
  status: TaskStatus;
  href: string;
  context?: string;
};

export type StudentToday = {
  firstName: string;
  zone: string;
  /** False: not (yet) a paid, active student, so the classroom is closed. */
  enrolled: boolean;
  /** When not enrolled: why the classroom is closed (display only); null when unknown. */
  access?: AccessPaused | null;
  /** Referral partner's display name, from the order's partnerCode; null for direct students. Display only. */
  partner: string | null;
  /** "Your monthly fee": receipt-paying students only (lib/today/fees.ts); null otherwise. */
  fee: StudentFee | null;
  nextClass: ClassItem | null;
  todayTask: TaskItem | null;
  continueItem: { title: string; detail: string; href: string; external: boolean } | null;
  course: {
    title: string;
    href: string;
    classesDone: number;
    classesTotal: number;
    nextUp: { label: string; href: string } | null;
    newActivity: number;
  };
  tasks: { submitted: number; total: number };
};

export type TeacherToday = {
  firstName: string;
  zone: string;
  classesToday: ClassItem[];
  /** The next class after today, when today is empty. */
  nextClass: ClassItem | null;
  /** Submissions from the teacher's cohorts in the last 7 days. */
  recentSubmissions: number;
  cohorts: number;
  /** Null when messaging is unavailable for this account. */
  unreadMessages: number | null;
};

export type RegistrationItem = {
  id: string;
  name: string;
  country: string;
  when: string;
  state: "paid" | "pending" | "review" | "other";
  stateLabel: string;
};

export type OpsToday = {
  roleLabel: string;
  firstName: string;
  zone: string;
  classesToday: ClassItem[];
  counts: { total: number; paid: number; pending: number; needsReview: number };
  /** Null when this role may not see individual student records. */
  recentRegistrations: RegistrationItem[] | null;
  unreadMessages: number | null;
  canSeeStudents: boolean;
};
