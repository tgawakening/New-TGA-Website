import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ModerationQueue } from "@/components/majlis/moderation-queue";
import { QueueSkeleton } from "@/components/majlis/skeletons";
import { majlisActor, type MajlisActor } from "@/lib/majlis/access";
import { moderationQueue } from "@/lib/majlis/moderation";
import { mayModerate } from "@/lib/majlis/rules";
import { appShellFor } from "@/lib/majlis/shell";
import { liftAction, moderateAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Moderation | The Global Awakening" };

/* The moderation queue: Super Admin, Manager and Community Lead only. The
 * staff check runs before any report is read; anyone else gets a 404. */
export default async function ModerationPage() {
  const shell = await appShellFor(["super_admin", "manager", "community_lead"]);
  if (!shell) redirect("/login?next=/moderation");
  const actor = await majlisActor();
  if (!actor || !mayModerate(actor)) notFound();
  return (
    <AppShell viewer={shell.viewer} activeId="moderation" forcedView={shell.view}>
      <Suspense fallback={<QueueSkeleton />}>
        <Queue actor={actor} />
      </Suspense>
    </AppShell>
  );
}

async function Queue({ actor }: { actor: MajlisActor }) {
  const data = await moderationQueue(actor);
  return <ModerationQueue data={data} actions={{ act: moderateAction, lift: liftAction }} now={new Date()} conversationBase="/majlis" />;
}
