import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { cohortProgress, teacherProgressCohorts } from "@/lib/lms/student-progress";
import type { MessagingActor } from "./access";
import { createDirectConversation } from "./conversations";
import { MessagingError, sendDirectMessage } from "./messages";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
type Input = { requestKey: string; kind: "REMINDER" | "APPRECIATION"; cohort: string; taskId: string; studentIds: string[]; body: string };
export async function broadcastToStudents(actor: MessagingActor, input: Input) {
  if (!["SUPER_ADMIN", "MANAGER", "TEACHER"].includes(actor.role)) throw new MessagingError("Not authorized.", 403);
  if (actor.role === "TEACHER" && !(await teacherProgressCohorts({ id: actor.userId ?? "", email: actor.email })).includes(input.cohort)) throw new MessagingError("Cohort not found.", 404);
  const ids = [...new Set(input.studentIds)].sort();
  if (!ids.length || ids.length !== input.studentIds.length || ids.length > 100 || !input.body.trim() || input.body.trim().length > 20000) throw new MessagingError("Invalid broadcast.", 400);
  const data = await cohortProgress(input.cohort);
  if (!data || !data.tasks.some(task => task.id === input.taskId && task.available)) throw new MessagingError("Task not found.", 404);
  const enrolled = new Set(data.students.map(student => student.id));
  if (ids.some(id => !enrolled.has(id))) throw new MessagingError("A selected student is no longer eligible.", 409);
  const prefix = hash(input.requestKey) + ":";
  const fingerprint = hash(JSON.stringify([input.kind, input.cohort, input.taskId, ids, input.body.trim()]));
  const requestKey = prefix + fingerprint;
  const broadcast = await prisma.$transaction(async tx => {
    // Serialize requests for one sender so the same client key cannot be used
    // concurrently with different payloads.
    await tx.$queryRaw`SELECT id FROM MessagingPrincipal WHERE id = ${actor.principalId} FOR UPDATE`;
    const previous = await tx.messageBroadcast.findFirst({ where: { senderPrincipalId: actor.principalId, requestKey: { startsWith: prefix } } });
    if (previous && previous.requestKey !== requestKey) throw new MessagingError("Broadcast key already used.", 409);
    return previous ?? tx.messageBroadcast.create({ data: { senderPrincipalId: actor.principalId, requestKey, kind: input.kind, cohortId: input.cohort, taskId: input.taskId, body: input.body.trim() } });
  });
  let sent = 0, skipped = 0;
  for (const studentId of ids) {
    const clientMessageId = `broadcast:${hash(`${broadcast.id}:${studentId}`)}`;
    const existing = await prisma.message.findUnique({ where: { senderPrincipalId_clientMessageId: { senderPrincipalId: actor.principalId, clientMessageId } }, select: { broadcastId: true } });
    if (existing) { if (existing.broadcastId !== broadcast.id) throw new MessagingError("Broadcast key already used.", 409); sent++; continue; }
    const submission = await prisma.lmsTaskSubmission.findUnique({ where: { taskId_studentId: { taskId: input.taskId, studentId } }, select: { id: true } });
    const matching = input.kind === "REMINDER" ? !submission : Boolean(submission);
    if (!matching) { skipped++; continue; }
    const conversation = await createDirectConversation(actor, { cohort: input.cohort, studentId, staffUserId: actor.role === "SUPER_ADMIN" ? null : actor.userId });
    await sendDirectMessage(actor, { conversationId: conversation.id, clientMessageId, body: input.body, broadcastId: broadcast.id });
    sent++;
  }
  return { id: broadcast.id, sent, skipped };
}
