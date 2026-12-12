/**
 * READ-ONLY. Compares the Sīrah classroom email audience before and after it
 * was scoped to the current batch. Issues SELECTs only and sends nothing.
 *
 *   node --env-file=.env.local --conditions=react-server --import tsx \
 *     scripts/check-sirah-email-audience.ts [email-that-must-not-be-included ...]
 *
 * Prints counts, never student details. Exits 1 if the audience holds anyone
 * without a current-batch order, or any of the given addresses.
 */
import assert from "node:assert/strict";
import { prisma } from "../lib/prisma";
import { sirahStudentCohortAccess } from "../lib/lms/access";
import { SIRAH_BATCH, SIRAH_SLUG } from "../lib/sirah/catalog";
import { listEnrolledStudents } from "../services/sirah-classroom-email.service";

async function main() {
  const now = new Date();
  const excluded = process.argv.slice(2).map((email) => email.trim().toLowerCase());
  const course = { slug: SIRAH_SLUG };
  const [orders, enrolments, after] = await Promise.all([
    prisma.sirahOrder.findMany({ where: { course, archivedAt: null }, select: { userId: true, batchCode: true } }),
    prisma.enrollment.findMany({ where: { course }, select: { userId: true } }),
    listEnrolledStudents(now),
  ]);
  const batch = new Set(orders.filter((order) => order.batchCode === SIRAH_BATCH).map((order) => order.userId));

  // The old audience: any order or enrolment on the course, then the gate.
  const seeded = [...new Set([...orders, ...enrolments].map((row) => row.userId))];
  const active = await prisma.user.findMany({ where: { id: { in: seeded }, status: "ACTIVE" }, select: { id: true } });
  const before = new Set<string>();
  for (const { id } of active) if ((await sirahStudentCohortAccess(id, now)).allowed) before.add(id);

  console.log({
    batch: SIRAH_BATCH,
    currentBatchOrderHolders: batch.size,
    recipientsBefore: before.size,
    recipientsAfter: after.length,
    removed: [...before].filter((id) => !after.some((student) => student.id === id)).length,
  });
  assert.ok(after.every((student) => batch.has(student.id)), "a recipient has no current-batch order");
  for (const [index, email] of excluded.entries())
    assert.ok(!after.some((student) => student.email.toLowerCase() === email), `excluded address #${index + 1} is still a recipient`);
  console.log("OK: every recipient holds a current-batch order.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
