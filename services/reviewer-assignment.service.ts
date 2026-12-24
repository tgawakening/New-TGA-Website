import "server-only";
import { prisma } from "@/lib/prisma";
import { ADMIN_FULL_GRANT, type StaffActor } from "@/lib/auth/admin-actor";
import { REVIEW_LEAD_GRANT, REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { recordAdminAction } from "@/lib/audit/admin-log";
import { enrolledStudentCohorts } from "@/lib/lms/cohort-students";
import { planDistribution, sameAccount } from "@/lib/lms/review-rules";
import { isProtectedSuperAdminEmail, SIRAH_TEAM_ROLES } from "@/lib/sirah/team-guard";

/*
 * Reviewer assignment: one reviewer (a Manager or Community Lead) owns the
 * review of each student's work. "manager" in names below means that reviewer.
 * One row per student (unique studentUserId); assigning again overwrites it.
 * Every write re-checks here, server-side, who is acting and that nobody is
 * given their own account, whatever the page offered.
 *
 * An assignment to someone who can no longer be assigned students is ignored:
 * the student counts as unassigned and can be given to someone else.
 */

export class ReviewerAssignmentError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 = 400) {
    super(message);
  }
}

const ASSIGNERS: readonly StaffActor["role"][] = ["SUPER_ADMIN", "ADMIN", "REVIEW_LEAD"];
export const canAssignReviewers = (actor: Pick<StaffActor, "role">) => ASSIGNERS.includes(actor.role);
function requireAssigner(actor: StaffActor) {
  if (!canAssignReviewers(actor)) throw new ReviewerAssignmentError(`Only the Super Admin, an Admin or a ${REVIEW_LEAD_LABEL} can assign students.`, 403);
}

export type ReviewManager = { id: string; email: string; fullName: string; role: "MANAGER" | "COMMUNITY_LEAD" };

/** The people who can own a student: active Managers and Community Leads.
 * Review Leads, Admins and the Super Admin manage assignments rather than
 * receive them, so they are left out whatever their account's own role is. */
export async function eligibleReviewers(): Promise<ReviewManager[]> {
  const users = await prisma.user.findMany({
    where: { role: { in: [...SIRAH_TEAM_ROLES] }, status: "ACTIVE" },
    select: { id: true, email: true, fullName: true, role: true },
    orderBy: { fullName: "asc" },
  });
  const grants = await prisma.roleGrant.findMany({ where: { userId: { in: users.map((user) => user.id) }, role: { in: [REVIEW_LEAD_GRANT, ADMIN_FULL_GRANT] }, revokedAt: null }, select: { userId: true } });
  const assigners = new Set(grants.map((grant) => grant.userId));
  return users
    .filter((user) => !assigners.has(user.id) && !isProtectedSuperAdminEmail(user.email))
    .map((user) => ({ id: user.id, email: user.email, fullName: user.fullName, role: user.role === "SIRAH_REVIEWER" ? "MANAGER" : "COMMUNITY_LEAD" }));
}

export type AssignedStudent = {
  id: string;
  email: string;
  fullName: string;
  cohort: string;
  managerId: string | null;
  /** Submissions with no staff review yet / with at least one. */
  pending: number;
  reviewed: number;
};

/** Enrolled students with their submission counts; `only` narrows by id. */
async function studentRows(managerIds: ReadonlySet<string>, only?: ReadonlySet<string>): Promise<AssignedStudent[]> {
  const students = (await enrolledStudentCohorts()).filter((student) => !only || only.has(student.id));
  if (!students.length) return [];
  const ids = students.map((student) => student.id);
  const [assignments, submissions] = await Promise.all([
    prisma.reviewerAssignment.findMany({ where: { studentUserId: { in: ids } }, select: { studentUserId: true, managerUserId: true } }),
    prisma.lmsTaskSubmission.findMany({ where: { studentId: { in: ids } }, select: { id: true, studentId: true } }),
  ]);
  const marks = submissions.length
    ? await prisma.lmsSubmissionStaffReview.findMany({ where: { submissionId: { in: submissions.map((entry) => entry.id) } }, select: { submissionId: true }, distinct: ["submissionId"] })
    : [];
  const owner = new Map(assignments.map((row) => [row.studentUserId, row.managerUserId]));
  const marked = new Set(marks.map((mark) => mark.submissionId));
  const counts = new Map(ids.map((id) => [id, { pending: 0, reviewed: 0 }]));
  for (const entry of submissions) counts.get(entry.studentId)![marked.has(entry.id) ? "reviewed" : "pending"] += 1;
  return students
    .map((student) => {
      const managerId = owner.get(student.id);
      return { id: student.id, email: student.email, fullName: student.fullName, cohort: student.cohortId, managerId: managerId && managerIds.has(managerId) ? managerId : null, ...counts.get(student.id)! };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** A manager's own queue: only students assigned to them, most waiting first. */
export async function reviewQueueFor(managerId: string) {
  const rows = await prisma.reviewerAssignment.findMany({ where: { managerUserId: managerId }, select: { studentUserId: true } });
  // A row can never be the manager's own (assigning refuses it); left out here too.
  const mine = new Set(rows.map((row) => row.studentUserId).filter((id) => id !== managerId));
  const students = mine.size ? await studentRows(new Set([managerId]), mine) : [];
  return {
    students: students.sort((a, b) => b.pending - a.pending || a.fullName.localeCompare(b.fullName)),
    pending: students.reduce((n, student) => n + student.pending, 0),
    reviewed: students.reduce((n, student) => n + student.reviewed, 0),
  };
}

export type ManagerActivity = ReviewManager & {
  students: number;
  /** Waiting among their assigned students. */
  pending: number;
  /** Submissions they have marked, whoever the student. */
  reviewed: number;
  /** Mean of the latest 0-3 score they gave each submission; null if none. */
  averageGiven: number | null;
  /** Their own student account's id, when they are also an enrolled student. */
  ownStudentId: string | null;
};

/** Every reviewer's load and marking, and every enrolled student's owner. */
export async function managersOverview(actor: StaffActor): Promise<{ managers: ManagerActivity[]; students: AssignedStudent[] }> {
  requireAssigner(actor);
  const managers = await eligibleReviewers();
  const [students, marks] = await Promise.all([
    studentRows(new Set(managers.map((manager) => manager.id))),
    prisma.lmsSubmissionStaffReview.findMany({
      where: { reviewerId: { in: managers.map((manager) => manager.id) } },
      select: { submissionId: true, reviewerId: true, qualityScore: true, reviewedAt: true },
      orderBy: { reviewedAt: "asc" },
    }),
  ]);
  return {
    students,
    managers: managers.map((manager) => {
      const own = students.filter((student) => student.managerId === manager.id);
      const given = marks.filter((mark) => mark.reviewerId === manager.id);
      const latest = new Map<string, number>();
      for (const mark of given) if (typeof mark.qualityScore === "number") latest.set(mark.submissionId, mark.qualityScore);
      const scores = [...latest.values()];
      return {
        ...manager,
        students: own.length,
        pending: own.reduce((n, student) => n + student.pending, 0),
        reviewed: new Set(given.map((mark) => mark.submissionId)).size,
        averageGiven: scores.length ? scores.reduce((n, score) => n + score, 0) / scores.length : null,
        ownStudentId: students.find((student) => sameAccount(manager, student))?.id ?? null,
      };
    }),
  };
}

/** Log rows hold up to 4,000 characters of detail, so long lists are split. */
const LOG_CHUNK = 40;

async function save(actor: StaffActor, groups: { managerId: string; studentIds: string[] }[], keepOwners?: string[]) {
  const all = groups.flatMap((group) => group.studentIds);
  return prisma.$transaction(async (tx) => {
    const before = new Map((await tx.reviewerAssignment.findMany({ where: { studentUserId: { in: all } }, select: { studentUserId: true, managerUserId: true } })).map((row) => [row.studentUserId, row.managerUserId]));
    const assignedAt = new Date();
    const saved = new Map<string, string[]>();
    for (const { managerId, studentIds } of groups) {
      const changed = studentIds.filter((id) => before.get(id) !== managerId && !(keepOwners && keepOwners.includes(before.get(id) ?? "")));
      if (!changed.length) continue;
      const existing = changed.filter((id) => before.has(id));
      const data = { managerUserId: managerId, assignedBy: actor.id.slice(0, 191), assignedAt };
      if (existing.length) await tx.reviewerAssignment.updateMany({ where: { studentUserId: { in: existing } }, data });
      const added = changed.filter((id) => !before.has(id));
      if (added.length) await tx.reviewerAssignment.createMany({ data: added.map((studentUserId) => ({ studentUserId, ...data })), skipDuplicates: true });
      for (let i = 0; i < changed.length; i += LOG_CHUNK)
        await recordAdminAction(actor, { action: "REVIEWER_ASSIGNED", targetType: "user", targetId: managerId, details: { students: changed.slice(i, i + LOG_CHUNK).map((id) => ({ id, from: before.get(id) ?? null })) } }, tx);
      saved.set(managerId, changed);
    }
    return saved;
  });
}

/** Share these students across the chosen reviewers. Anyone the chosen ones
 * cannot take (their own record) goes to another eligible reviewer instead. */
function shareOut(pool: AssignedStudent[], chosen: ReviewManager[], everyone: ReviewManager[], load: (id: string) => number) {
  const first = planDistribution(pool, chosen.map((manager) => ({ ...manager, load: load(manager.id) })));
  const given = (id: string) => first.plan.filter((entry) => entry.managerId === id).length;
  const rest = planDistribution(pool.filter((student) => first.left.includes(student.id)), everyone.map((manager) => ({ ...manager, load: load(manager.id) + given(manager.id) })));
  const plan = [...first.plan, ...rest.plan];
  return everyone.map((manager) => ({ managerId: manager.id, studentIds: plan.filter((entry) => entry.managerId === manager.id).map((entry) => entry.studentId) }));
}

/** Where a reviewer's own student record went, so the page can say so. */
export type OwnRecord = { reviewer: string; givenTo: string | null };
function ownRecords(pool: AssignedStudent[], chosen: ReviewManager[], everyone: ReviewManager[], saved: Map<string, string[]>): OwnRecord[] {
  return chosen.flatMap((reviewer) => {
    const own = pool.find((student) => sameAccount(reviewer, student));
    return own ? [{ reviewer: reviewer.fullName, givenTo: everyone.find((other) => saved.get(other.id)?.includes(own.id))?.fullName ?? null }] : [];
  });
}

/** Give these students to one manager, replacing any current owner. */
export async function assignStudents(actor: StaffActor, studentIds: string[], managerUserId: string) {
  requireAssigner(actor);
  const manager = (await eligibleReviewers()).find((entry) => entry.id === managerUserId);
  if (!manager) throw new ReviewerAssignmentError("Choose an active Manager or Community Lead.", 404);
  const enrolled = new Map((await enrolledStudentCohorts()).map((student) => [student.id, student]));
  const ids = [...new Set(studentIds)];
  for (const id of ids) {
    // Before the enrolment check, so self-assignment is always refused as such.
    if (sameAccount(manager, { id, email: enrolled.get(id)?.email })) throw new ReviewerAssignmentError(`${manager.fullName} cannot review their own account.`);
    if (!enrolled.has(id)) throw new ReviewerAssignmentError("That student is not currently enrolled.", 404);
  }
  const saved = await save(actor, [{ managerId: manager.id, studentIds: ids }]);
  return { assigned: saved.get(manager.id)?.length ?? 0 };
}

/** Give `count` unassigned students, in name order, to one reviewer. Their own
 * record never counts: if its turn comes, it goes to someone else instead. */
export async function assignNumber(actor: StaffActor, managerUserId: string, count: number) {
  requireAssigner(actor);
  const everyone = await eligibleReviewers();
  const manager = everyone.find((entry) => entry.id === managerUserId);
  if (!manager) throw new ReviewerAssignmentError("Choose an active Manager or Community Lead.", 404);
  if (!Number.isInteger(count) || count < 1) throw new ReviewerAssignmentError("Enter a whole number of at least 1.");
  const activeIds = everyone.map((entry) => entry.id);
  const students = await studentRows(new Set(activeIds));
  const unassigned = students.filter((student) => !student.managerId);
  if (count > unassigned.length) throw new ReviewerAssignmentError(unassigned.length ? `Only ${unassigned.length} ${unassigned.length === 1 ? "student is" : "students are"} unassigned.` : "Every student is already assigned.");
  const mine = unassigned.filter((student) => !sameAccount(manager, student)).slice(0, count);
  const own = unassigned.slice(0, count).filter((student) => sameAccount(manager, student));
  const pool = [...mine, ...own];
  const groups = shareOut(pool, [manager], everyone, (id) => students.filter((student) => student.managerId === id).length);
  const saved = await save(actor, groups, activeIds);
  return { assigned: saved.get(manager.id)?.length ?? 0, own: ownRecords(own, [manager], everyone, saved) };
}

/** Share every unassigned student across the chosen reviewers, evening out load. */
export async function distributeUnassigned(actor: StaffActor, managerUserIds: string[]) {
  requireAssigner(actor);
  const everyone = await eligibleReviewers();
  const chosen = everyone.filter((manager) => managerUserIds.includes(manager.id));
  if (!chosen.length || chosen.length !== new Set(managerUserIds).size) throw new ReviewerAssignmentError("Choose at least one active Manager or Community Lead.", 404);
  const activeIds = everyone.map((manager) => manager.id);
  const students = await studentRows(new Set(activeIds));
  const pool = students.filter((student) => !student.managerId);
  const groups = shareOut(pool, chosen, everyone, (id) => students.filter((student) => student.managerId === id).length);
  // keepOwners: a student someone assigned in the meantime stays with them.
  const saved = await save(actor, groups, activeIds);
  return { assigned: [...saved.values()].reduce((n, ids) => n + ids.length, 0), own: ownRecords(pool, chosen, everyone, saved) };
}
