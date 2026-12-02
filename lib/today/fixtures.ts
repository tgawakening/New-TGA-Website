import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import type { ClassItem, FamilyToday, OpsToday, StudentToday, TeacherToday } from "./types";

/* SAMPLE DATA, for two uses only:
 *  1. The design preview (/today/preview), which is not served in production
 *     except to the Super Admin, and always carries a "Sample data" banner.
 *  2. The Family view's placeholder source (lib/today/guardian.ts) until
 *     guardian links are modelled.
 * Nothing here is ever mixed into a real role's data. Names are fictional. */

const MIN = 60 * 1000;

function cls(id: string, title: string, at: Date, clock: ClassroomClock, phase: ClassItem["phase"], extra: Partial<ClassItem> = {}): ClassItem {
  return { id, title, startsAt: at.toISOString(), phase, when: clock.longDate.format(at), time: clock.time.format(at), durationMin: 90, href: "#", ...extra };
}

export function studentFixture(now: Date, clock: ClassroomClock): StudentToday {
  return {
    firstName: "Maryam",
    zone: clock.zoneName,
    enrolled: true,
    nextClass: cls("s-next", "The Year of Sorrow and the journey to Ṭāʾif", new Date(now.getTime() + 2 * 60 * MIN + 14 * MIN), clock, "upcoming"),
    todayTask: { id: "t1", title: "Reflection: what did patience look like in Makkah?", status: "not_started", href: "#", context: "From Week 6 · The boycott years" },
    continueItem: { title: "Week 6 · The boycott of Banū Hāshim", detail: "Recording · Thu 27 Nov", href: "#", external: false },
    course: {
      title: "Sīrah | Beyond Chronology",
      href: "#",
      classesDone: 6,
      classesTotal: 24,
      nextUp: { label: "The Year of Sorrow", href: "#" },
      newActivity: 3,
    },
    tasks: { submitted: 5, total: 6 },
  };
}

export function teacherFixture(now: Date, clock: ClassroomClock): TeacherToday {
  return {
    firstName: "Kareem",
    zone: clock.zoneName,
    classesToday: [
      cls("c1", "Ḥalaqah: reading circle, Week 7", new Date(now.getTime() + 45 * MIN), clock, "upcoming", { cohort: "beyond-chronology-2026" }),
      cls("c2", "The Year of Sorrow and the journey to Ṭāʾif", new Date(now.getTime() + 4 * 60 * MIN), clock, "upcoming", { cohort: "beyond-chronology-2026" }),
    ],
    nextClass: null,
    recentSubmissions: 14,
    cohorts: 2,
    unreadMessages: 5,
  };
}

export function opsFixture(now: Date, clock: ClassroomClock, roleLabel = "Super Admin"): OpsToday {
  const ago = (min: number) => clock.shortDate.format(new Date(now.getTime() - min * MIN));
  const lead = roleLabel === "Community Lead";
  return {
    roleLabel,
    firstName: "Amina",
    zone: clock.zoneName,
    classesToday: [
      cls("o1", "Ḥalaqah: reading circle, Week 7", new Date(now.getTime() - 20 * MIN), clock, "live", { cohort: "beyond-chronology-2026" }),
      cls("o2", "The Year of Sorrow and the journey to Ṭāʾif", new Date(now.getTime() + 4 * 60 * MIN), clock, "upcoming", { cohort: "beyond-chronology-2026" }),
    ],
    counts: { total: 312, paid: 241, pending: 58, needsReview: 7 },
    recentRegistrations: lead
      ? null
      : [
          { id: "r1", name: "Hafsa Rahman", country: "United Kingdom", when: ago(35), state: "review", stateLabel: "Receipt to review" },
          { id: "r2", name: "Idris Okafor", country: "Nigeria", when: ago(140), state: "paid", stateLabel: "Paid" },
          { id: "r3", name: "Zaynab Ali", country: "Pakistan", when: ago(300), state: "pending", stateLabel: "Awaiting payment" },
          { id: "r4", name: "Bilal Haddad", country: "Canada", when: ago(1440), state: "paid", stateLabel: "Paid" },
        ],
    unreadMessages: lead ? null : 2,
    canSeeStudents: !lead,
  };
}

export function familyFixture(now: Date, clock: ClassroomClock): Omit<FamilyToday, "firstName"> {
  return {
    placeholder: true,
    children: [
      {
        id: "k1",
        name: "Yusuf",
        course: "Sīrah | Beyond Chronology",
        nextClass: cls("k1c", "The Year of Sorrow and the journey to Ṭāʾif", new Date(now.getTime() + 26 * 60 * MIN), clock, "upcoming"),
        tasks: [
          { id: "k1t1", title: "Reflection: what did patience look like in Makkah?", status: "not_started", href: "#" },
          { id: "k1t2", title: "Map the hijrah to Abyssinia", status: "submitted", href: "#" },
        ],
        feedback: [{ id: "f1", from: "Ustadh Kareem", excerpt: "A thoughtful answer, Yusuf. Look again at how the Companions supported one another.", when: "Yesterday" }],
      },
      {
        id: "k2",
        name: "Safiyyah",
        course: "Sīrah | Beyond Chronology",
        nextClass: null,
        tasks: [],
        feedback: [],
      },
    ],
  };
}
