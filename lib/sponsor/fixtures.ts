import { submissionFixture } from "@/lib/classwork/fixtures";
import { DEFAULT_RUBRIC } from "@/lib/classwork/status";
import type { SponsorAdminData } from "./admin";
import type { SponsoredStudentDetail, SponsoredStudentSummary } from "./dashboard";

/* SAMPLE DATA for the design preview only. Fictional people. */

const DAY = 86_400_000;

export function sponsorStudentsFixture(now: Date): SponsoredStudentSummary[] {
  return [
    {
      id: "s-maryam", name: "Maryam Siddiqui", enrolled: true, cohort: "Sīrah 2026", since: new Date(now.getTime() - 64 * DAY).toISOString(),
      lessons: { done: 7, total: 8 }, classes: { attended: 6, held: 7 }, recordings: { watched: 5 },
      tasks: { total: 6, submitted: 1, reviewed: 3, needsAnotherTry: 1, notStarted: 1 }, lastActivity: new Date(now.getTime() - DAY).toISOString(),
    },
    {
      id: "s-bilal", name: "Bilal Haddad", enrolled: true, cohort: "Sīrah 2026", since: new Date(now.getTime() - 30 * DAY).toISOString(),
      lessons: { done: 4, total: 8 }, classes: { attended: 3, held: 7 }, recordings: { watched: 2 },
      tasks: { total: 6, submitted: 2, reviewed: 1, needsAnotherTry: 0, notStarted: 3 }, lastActivity: new Date(now.getTime() - 4 * DAY).toISOString(),
    },
  ];
}

export function sponsorStudentFixture(now: Date, withFocus: boolean): SponsoredStudentDetail {
  const s = sponsorStudentsFixture(now)[0];
  const due = (d: number) => new Date(now.getTime() + d * DAY).toISOString();
  const tasks_: SponsoredStudentDetail["tasks_"] = [
    { id: "t7", title: "Map the boycott years", type: "worksheet", dueAt: due(-1), chip: "reviewed", submittedAt: due(-2) },
    { id: "t6", title: "Reflection: patience in the Year of Sorrow", type: "reflection", dueAt: due(-8), chip: "reviewed", submittedAt: due(-9) },
    { id: "t5", title: "Notes on the journey to Ṭāʾif", type: "notes", dueAt: due(-15), chip: "needs_another_try", submittedAt: due(-16) },
    { id: "t4", title: "Timeline of the first revelation", type: "worksheet", dueAt: due(-22), chip: "reviewed", submittedAt: due(-23) },
    { id: "t8", title: "Draw the route of the hijrah", type: "drawing", dueAt: due(3), chip: "submitted", submittedAt: due(0) },
    { id: "t9", title: "Reflection: the pledge of ‘Aqabah", type: "reflection", dueAt: due(9), chip: "not_started", submittedAt: null },
  ];
  const submission = submissionFixture(now, "reviewed");
  return {
    ...s,
    tasks_,
    focus: withFocus ? { task: tasks_[0], submission: { ...submission, comments: submission.comments.map((c) => ({ ...c, mine: false })) }, rubric: DEFAULT_RUBRIC } : null,
  };
}

export function sponsorAdminFixture(now: Date): SponsorAdminData {
  const ago = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  return {
    sponsors: [
      {
        userId: "sp-khadijah", name: "Khadijah Morgan", email: "khadijah@example.org", since: ago(70),
        links: [
          { id: "l1", studentUserId: "s-maryam", studentName: "Maryam Siddiqui", studentEmail: "maryam@example.org", startedAt: ago(64), note: "Full fees, 2026" },
          { id: "l2", studentUserId: "s-bilal", studentName: "Bilal Haddad", studentEmail: "bilal@example.org", startedAt: ago(30), note: null },
        ],
      },
      { userId: "sp-trust", name: "Al-Noor Education Trust", email: "grants@example.org", since: ago(12), links: [] },
    ],
    students: [
      { id: "s-amina", name: "Amina Yusuf", email: "amina@example.org", sponsored: 0 },
      { id: "s-bilal", name: "Bilal Haddad", email: "bilal@example.org", sponsored: 1 },
      { id: "s-hamza", name: "Hamza Okafor", email: "hamza@example.org", sponsored: 0 },
      { id: "s-idris", name: "Idris Bello", email: "idris@example.org", sponsored: 0 },
      { id: "s-layla", name: "Layla Rahman", email: "layla@example.org", sponsored: 0 },
      { id: "s-maryam", name: "Maryam Siddiqui", email: "maryam@example.org", sponsored: 1 },
    ],
    ended: [{ id: "l0", sponsorName: "Khadijah Morgan", studentName: "Yusuf Ali", startedAt: ago(400), endedAt: ago(40) }],
  };
}
