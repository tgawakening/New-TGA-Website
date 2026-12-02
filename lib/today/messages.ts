import "server-only";
import { Prisma } from "@prisma/client";
import { messagingActor } from "@/lib/messaging/access";
import { listConversations } from "@/lib/messaging/queries";
import { superAdminUnreadMessages } from "@/lib/messaging/admin-unread";

/** Unread messages across the viewer's authorised conversations, using the
 * messaging module's own actor and authorisation rules. Null when this
 * account has no messaging (e.g. Community Lead) or the tables are absent. */
export async function unreadMessagesForViewer(): Promise<number | null> {
  try {
    const actor = await messagingActor();
    if (!actor) return null;
    if (actor.role === "SUPER_ADMIN") return await superAdminUnreadMessages();
    const { items } = await listConversations(actor, null, 50);
    return items.reduce((sum, item) => sum + item.unread, 0);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return null;
    throw error;
  }
}
