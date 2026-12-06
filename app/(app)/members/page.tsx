import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { MemberDirectory } from "@/components/majlis/member-directory";
import { DirectorySkeleton } from "@/components/majlis/skeletons";
import { majlisActor, type MajlisActor } from "@/lib/majlis/access";
import { directory, type DirectoryQuery } from "@/lib/majlis/profiles";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";
import { messageAction, restrictAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Members | The Global Awakening" };

/* The member directory. majlisActor() runs first; the directory itself never
 * returns a private profile or anyone blocked either way. */
export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect("/login?next=/members");
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("members", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="members" forcedView={shell.view}>
        <ComingSoon feature="members" view={shell.view} />
      </AppShell>
    );
  }
  const actor = await majlisActor();
  const p = await searchParams;
  const clean = (v?: string) => (v && v.trim() && v.length <= 120 ? v.trim() : null);
  const query: DirectoryQuery = { q: clean(p.q), field: clean(p.field), interest: clean(p.interest) };
  return (
    <AppShell viewer={shell.viewer} activeId="members" forcedView={shell.view}>
      {!actor || actor.sanctions.banned ? (
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      ) : (
        <Suspense fallback={<DirectorySkeleton />}>
          <Directory actor={actor} query={query} />
        </Suspense>
      )}
    </AppShell>
  );
}

async function Directory({ actor, query }: { actor: MajlisActor; query: DirectoryQuery }) {
  const [data, own] = await Promise.all([directory(actor, query), actor.userId ? prisma.memberProfile.findUnique({ where: { userId: actor.userId }, select: { id: true } }) : null]);
  return <MemberDirectory {...data} query={query} basePath="/members" hasProfile={Boolean(own)} actions={actor.userId ? { message: messageAction, restrict: restrictAction } : null} />;
}
