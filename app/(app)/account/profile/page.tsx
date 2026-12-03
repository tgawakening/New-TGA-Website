import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { ProfileForm } from "@/components/majlis/profile-form";
import { majlisActor } from "@/lib/majlis/access";
import { myProfile } from "@/lib/majlis/profiles";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";
import { saveProfileAction } from "../../members/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your profile | The Global Awakening" };

/** My account → Profile: the member's own Majlis profile. */
export default async function ProfilePage() {
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect("/login?next=/account/profile");
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("majlis", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="account" forcedView={shell.view}>
        <ComingSoon feature="majlis" />
      </AppShell>
    );
  }
  const actor = await majlisActor();
  return (
    <AppShell viewer={shell.viewer} activeId="account" forcedView={shell.view}>
      {!actor?.userId || actor.sanctions.banned ? (
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      ) : (
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline">
            <ArrowLeftIcon className="size-4" aria-hidden="true" /> My account
          </Link>
          <div>
            <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Your profile</h1>
            <p className="text-base text-muted-foreground">How other members see you in the Majlis. You choose who can see it.</p>
          </div>
          <ProfileForm initial={await myProfile(actor)} accountName={actor.name} save={saveProfileAction} />
        </div>
      )}
    </AppShell>
  );
}
