import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { cohortStudents } from "@/lib/lms/cohort-students";
import { teacherProgressCohorts } from "@/lib/lms/student-progress";
import { mayAccessDirectConversation, type PolicyMember } from "./policy";
import type { MessagingActor } from "./access";
import { MessagingError } from "./messages";

/** Staff may be a database user or the server-owned super-admin principal.
 * studentId and staffUserId are targets, never the identity of the caller. */
export async function createDirectConversation(actor: MessagingActor, input: { cohort: string; studentId: string; staffUserId: string | null }) {
  const { cohort, studentId, staffUserId } = input;
  if (!cohort || !studentId || studentId === staffUserId) throw new MessagingError("Invalid conversation.", 400);
  const [students, staff] = await Promise.all([
    cohortStudents(cohort),
    staffUserId ? prisma.user.findUnique({ where: { id: staffUserId }, select: { id: true, email: true, role: true, status: true } }) : null,
  ]);
  const student = students.find(row => row.id === studentId);
  if (!student || (staffUserId && (!staff || staff.status !== "ACTIVE" || staff.role === "SIRAH_VIEWER"))) throw new MessagingError("Conversation not found.", 404);
  // Require the authenticated caller to be one of the proposed participants.
  if (actor.userId !== studentId && (staffUserId === null ? actor.role !== "SUPER_ADMIN" : actor.userId !== staffUserId)) throw new MessagingError("Conversation not found.", 404);
  const staffRole = !staffUserId ? "SUPER_ADMIN" : staff?.role === "SIRAH_REVIEWER" ? "MANAGER" : "TEACHER";
  const staffCohorts = staff && staffRole === "TEACHER" ? await teacherProgressCohorts(staff) : [];
  const members: PolicyMember[] = [
    { principalId: "student", role: "STUDENT", active: true, cohorts: [cohort] },
    { principalId: "staff", role: staffRole, active: true, cohorts: staffCohorts },
  ];
  if (!mayAccessDirectConversation("student", cohort, members)) throw new MessagingError("Conversation not found.", 404);
  const studentPrincipal = await prisma.messagingPrincipal.upsert({ where: { userId: studentId }, update: {}, create: { userId: studentId, principalKey: `user:${studentId}` } });
  const staffPrincipal = staffUserId
    ? await prisma.messagingPrincipal.upsert({ where: { userId: staffUserId }, update: {}, create: { userId: staffUserId, principalKey: `user:${staffUserId}` } })
    : await prisma.messagingPrincipal.upsert({ where: { principalKey: "system:super-admin" }, update: {}, create: { principalKey: "system:super-admin" } });
  const directKey = createHash("sha256").update(JSON.stringify(["COHORT", cohort, ...[studentPrincipal.id, staffPrincipal.id].sort()])).digest("hex");
  return prisma.conversation.upsert({
    where: { directKey }, update: {},
    create: { type: "DIRECT", directKey, contextType: "COHORT", contextId: cohort, participants: { create: [
      { principalId: studentPrincipal.id, role: "STUDENT" },
      { principalId: staffPrincipal.id, role: staffRole },
    ] } },
    select: { id: true },
  });
}
