import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { EmptyState } from "@/components/app/empty-state";
import { ChatLayout } from "@/components/majlis/chat-layout";
import { List } from "@/components/majlis/conversation-list-server";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { ConversationListSkeleton } from "@/components/majlis/skeletons";
import { majlisActor } from "@/lib/majlis/access";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The Majlis | The Global Awakening" };

/* The Majlis home: the conversation list (on phones, the whole screen).
 * majlisActor() runs first; only members see any conversation. */
export default async function MajlisPage() {
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect("/login?next=/majlis");
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("majlis", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view}>
        <ComingSoon feature="majlis" view={shell.view} />
      </AppShell>
    );
  }
  const actor = await majlisActor();
  return (
    <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view} layout={actor && !actor.sanctions.banned ? "chat" : "page"}>
      {!actor || actor.sanctions.banned ? (
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      ) : (
        <ChatLayout showList list={<Suspense fallback={<ConversationListSkeleton />}><List actor={actor} /></Suspense>}>
          <div className="flex h-full items-center justify-center px-6">
            <EmptyState illustration="conversation" title="Choose a space or a conversation to start reading." />
          </div>
        </ChatLayout>
      )}
    </AppShell>
  );
}
