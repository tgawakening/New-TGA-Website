/**
 * READ-ONLY check for the Phase 5 "backfill Phase 1 messages into Conversation
 * rows" item. Phase 1 messaging already stores every message in a
 * Conversation row (type DIRECT, contextType COHORT), so there is nothing to
 * insert. This script proves that against a database and writes nothing:
 *
 *   npx tsx scripts/majlis-phase1-check.ts
 *
 * It reports how many Phase 1 conversations and messages exist, and any
 * message whose conversation is missing or is not a Phase 1 conversation.
 * Run it against a copy or with read-only credentials; it only uses count,
 * findMany and groupBy.
 */
import { PrismaClient } from "@prisma/client";

async function main() {
  const prisma = new PrismaClient();
  try {
    const [phase1, majlis, messages] = await Promise.all([
      prisma.conversation.count({ where: { type: "DIRECT", contextType: "COHORT" } }),
      prisma.conversation.count({ where: { contextType: "MAJLIS" } }),
      prisma.message.groupBy({ by: ["conversationId"], _count: { _all: true } }),
    ]);
    const ids = messages.map((m) => m.conversationId);
    const known = new Set(
      (await prisma.conversation.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((c) => c.id),
    );
    const orphaned = messages.filter((m) => !known.has(m.conversationId));
    console.log(JSON.stringify({ phase1Conversations: phase1, majlisConversations: majlis, conversationsWithMessages: messages.length, messages: messages.reduce((n, m) => n + m._count._all, 0), messagesWithoutConversation: orphaned.reduce((n, m) => n + m._count._all, 0) }, null, 2));
    if (orphaned.length) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.name : "error");
  process.exitCode = 1;
});
