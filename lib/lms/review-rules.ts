/** Who may review whose work, and how students are shared out. Pure and
 * client-safe: the assignment picker and the server use the same rules. */

type Account = { id: string; email?: string | null };
const mail = (value?: string | null) => value?.trim().toLowerCase() || null;

/** Whether two accounts are the same person: the same user id or email. */
export function sameAccount(a: Account, b: Account) {
  return a.id === b.id || (mail(a.email) !== null && mail(a.email) === mail(b.email));
}

/** What a staff member may review. `students` null = any student. `self` is
 * the account they can never review (null only for the env Super Admin, who is
 * not a user account). */
export type ReviewScope = { students: readonly string[] | null; self: Account | null };
export const NO_REVIEWS: ReviewScope = { students: [], self: null };

export function mayReviewStudent(scope: ReviewScope, student: Account) {
  if (scope.self && sameAccount(scope.self, student)) return false;
  return scope.students === null || scope.students.includes(student.id);
}

/** Share students across managers, always to the least loaded one who is not
 * the student. Students nobody else can take are returned as `left`. */
export function planDistribution<S extends Account, M extends Account>(students: readonly S[], managers: readonly (M & { load: number })[]) {
  const load = new Map(managers.map((manager) => [manager.id, manager.load]));
  const plan: { studentId: string; managerId: string }[] = [];
  const left: string[] = [];
  for (const student of students) {
    const [next] = managers.filter((manager) => !sameAccount(manager, student)).sort((a, b) => load.get(a.id)! - load.get(b.id)!);
    if (!next) {
      left.push(student.id);
      continue;
    }
    load.set(next.id, load.get(next.id)! + 1);
    plan.push({ studentId: student.id, managerId: next.id });
  }
  return { plan, left };
}
