import "server-only";
import { prisma } from "@/lib/prisma";
import { authorizeConversation, type MajlisActor } from "./access";
import { conversationDetail } from "./messages";
import { mayModerate } from "./rules";
import { MAJLIS_CONTEXT, MAJLIS_TYPE, type MessageView } from "./types";

/* A class's discussion is its cohort's Majlis group: a group conversation
 * whose contextId is the cohort (created by staff in the Majlis). The session
 * page's Discussion tab previews it and links into it, so a class
 * conversation lives in one place. No new column: the cohort is the link.
 * authorizeConversation runs before any message is read. */

export type ClassDiscussion =
  | { state: "open"; id: string; title: string; description: string | null; joined: boolean; memberCount: number | null; unread: number; recent: MessageView[] }
  | { state: "none"; canStart: boolean; startHref: string }
  | { state: "closed"; banned: boolean };

export async function classDiscussion(actor: MajlisActor | null, cohortId: string | null): Promise<ClassDiscussion> {
  if (!actor || actor.sanctions.banned) return { state: "closed", banned: Boolean(actor?.sanctions.banned) };
  const startHref = `/majlis/new-group${cohortId ? `?cohort=${encodeURIComponent(cohortId)}` : ""}`;
  if (!cohortId) return { state: "none", canStart: false, startHref };
  // The oldest open group for the cohort is the class's group.
  const group = await prisma.conversation.findFirst({
    where: { contextType: MAJLIS_CONTEXT, type: MAJLIS_TYPE.space, kind: "group", contextId: cohortId, archivedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, title: true },
  });
  if (!group || !(await authorizeConversation(actor, group.id))) return { state: "none", canStart: mayModerate(actor), startHref };
  const detail = await conversationDetail(actor, group.id, group.title ?? "Class discussion");
  const live = detail.messages.filter((m) => m.state === "ok");
  return {
    state: "open",
    id: group.id,
    title: detail.title,
    description: detail.description,
    joined: detail.joined,
    memberCount: detail.memberCount,
    unread: detail.joined ? live.filter((m) => m.sequence > detail.lastReadSequence && !m.mine).length : 0,
    recent: live.slice(-3),
  };
}
