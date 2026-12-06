import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { ChatLayout } from "@/components/majlis/chat-layout";
import { ConversationLive } from "@/components/majlis/conversation-live";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { ConversationListSkeleton, ConversationSkeleton } from "@/components/majlis/skeletons";
import { majlisActor, type MajlisActor } from "@/lib/majlis/access";
import { listConversations } from "@/lib/majlis/conversations";
import { conversationDetail } from "@/lib/majlis/messages";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";
import { List } from "@/components/majlis/conversation-list-server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The Majlis | The Global Awakening" };

/* One conversation. The member gate runs first, then the conversation must be
 * in the member's own list (listConversations applies the read policy) and
 * conversationDetail checks it again before reading any message. */
export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect(`/login?next=/majlis/${encodeURIComponent(id)}`);
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("majlis", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view}>
        <ComingSoon feature="majlis" view={shell.view} />
      </AppShell>
    );
  }
  const actor = await majlisActor();
  if (!actor || actor.sanctions.banned) {
    return (
      <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view}>
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      </AppShell>
    );
  }
  return (
    <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view} layout="chat">
      <ChatLayout showList={false} list={<Suspense fallback={<ConversationListSkeleton />}><List actor={actor} activeId={id} /></Suspense>}>
        <Suspense fallback={<ConversationSkeleton />}>
          <Conversation actor={actor} id={id} />
        </Suspense>
      </ChatLayout>
    </AppShell>
  );
}

async function Conversation({ actor, id }: { actor: MajlisActor; id: string }) {
  const lists = await listConversations(actor);
  const summary = [...lists.spaces, ...lists.groups, ...lists.dms].find((c) => c.id === id);
  if (!summary) notFound();
  const detail = await conversationDetail(actor, id, summary.title).catch(() => null);
  if (!detail) notFound();
  return <ConversationLive initial={{ ...detail, other: summary.other }} memberHref={summary.other ? `/members/${summary.other.userId}` : null} />;
}
