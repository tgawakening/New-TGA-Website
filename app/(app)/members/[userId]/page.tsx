import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { MemberProfileCard } from "@/components/majlis/member-profile-card";
import { majlisActor } from "@/lib/majlis/access";
import { memberCard } from "@/lib/majlis/profiles";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";
import { messageAction, restrictAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Member | The Global Awakening" };

/** One member's profile. memberCard() refuses private profiles (except to
 * their owner and moderators) and anyone who blocked the viewer. */
export default async function MemberPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect(`/login?next=/members/${encodeURIComponent(userId)}`);
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("members", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="members" forcedView={shell.view}>
        <ComingSoon feature="members" view={shell.view} />
      </AppShell>
    );
  }
  const actor = await majlisActor();
  if (!actor || actor.sanctions.banned) {
    return (
      <AppShell viewer={shell.viewer} activeId="members" forcedView={shell.view}>
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      </AppShell>
    );
  }
  const member = await memberCard(actor, userId);
  if (!member) notFound();
  return (
    <AppShell viewer={shell.viewer} activeId="members" forcedView={shell.view}>
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <Link href="/members" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline">
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> Members
        </Link>
        <MemberProfileCard member={member} full actions={actor.userId ? { message: messageAction, restrict: restrictAction } : null} directoryPath="/members" />
      </div>
    </AppShell>
  );
}
