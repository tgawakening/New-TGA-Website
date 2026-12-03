import "server-only";
import type { MajlisActor } from "@/lib/majlis/access";
import { listConversations } from "@/lib/majlis/conversations";
import { mayModerate } from "@/lib/majlis/rules";
import { ConversationList } from "./chat-layout";

/** The member's conversation list (listConversations applies the read policy). */
export async function List({ actor, activeId = null }: { actor: MajlisActor; activeId?: string | null }) {
  const lists = await listConversations(actor);
  return (
    <ConversationList
      lists={lists}
      activeId={activeId}
      basePath="/majlis"
      now={new Date()}
      membersHref="/members"
      newGroupHref={mayModerate(actor) ? "/majlis/new-group" : null}
      classMessagesHref={actor.staff ? "/admin/sirah/messages" : actor.teacher ? "/seerah/classroom/teaching/messages" : "/seerah/classroom/messages"}
    />
  );
}
