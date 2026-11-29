/** Pure policy for a single cohort-scoped direct conversation. */
export type MessagingRole = "SUPER_ADMIN" | "MANAGER" | "TEACHER" | "STUDENT";
export type PolicyMember = {
  principalId: string;
  role: MessagingRole;
  active: boolean;
  cohorts: readonly string[];
};

/** A direct thread always has one student and one staff member. Both the
 * current account state and current cohort assignment must still match. */
export function mayAccessDirectConversation(
  actorId: string,
  cohort: string,
  members: readonly PolicyMember[],
): boolean {
  if (!cohort || members.length !== 2 || new Set(members.map(member => member.principalId)).size !== 2) return false;
  if (!members.some(member => member.principalId === actorId) || members.some(member => !member.active)) return false;
  const students = members.filter(member => member.role === "STUDENT");
  const staff = members.filter(member => member.role !== "STUDENT");
  if (students.length !== 1 || staff.length !== 1 || !students[0].cohorts.includes(cohort)) return false;
  return staff[0].role === "SUPER_ADMIN" || staff[0].role === "MANAGER" ||
    (staff[0].role === "TEACHER" && staff[0].cohorts.includes(cohort));
}
