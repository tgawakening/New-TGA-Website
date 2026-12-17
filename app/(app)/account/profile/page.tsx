import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen, isLearnerOnly } from "@/lib/app/launch-flags";
import { AccountNameForm } from "@/components/app/account-name-form";
import { Card } from "@/components/ui/card";
import { ACCOUNT_NAME_MAX, viewLabel, type AppView, type ViewLabels } from "@/lib/app/nav";
import { MajlisClosed } from "@/components/majlis/majlis-closed";
import { ProfileForm } from "@/components/majlis/profile-form";
import { majlisActor } from "@/lib/majlis/access";
import { myProfile } from "@/lib/majlis/profiles";
import { appShellFor, MEMBER_VIEWS } from "@/lib/majlis/shell";
import { saveProfileAction } from "../../members/actions";
import { cancelEmailChangeAction, requestEmailChangeAction, saveAccountNameAction, sendPasswordResetAction } from "../actions";
import { AccountSignInForm } from "@/components/app/account-sign-in-form";
import { pendingEmailChange } from "@/services/account-email.service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My account | The Global Awakening" };

/** My account. For teachers and the team: their name (editable), email and
 * role, then their Majlis profile once the Majlis is open to them. For a
 * student: their Majlis profile (Coming soon until it launches); a student's
 * account and payments stay on /dashboard. */
export default async function ProfilePage({ searchParams }: { searchParams?: Promise<{ email?: string }> } = {}) {
  const shell = await appShellFor(MEMBER_VIEWS);
  if (!shell) redirect("/login?next=/account/profile");
  const team = !isLearnerOnly(shell.viewer.views);
  // Teachers change their own sign-in email and reset their password here.
  const teacher = shell.viewer.views.includes("teacher") && Boolean(shell.userId);
  const pending = teacher && shell.userId ? await pendingEmailChange(shell.userId) : null;
  const emailChanged = (await searchParams)?.email === "changed";
  const majlisOpen = featureOpen("majlis", shell.viewer.views);
  const signIn = teacher ? (
    <AccountSignInForm
      email={shell.viewer.email}
      pending={pending ? { newEmail: pending.newEmail, expiresLabel: pending.expiresAt.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Karachi" }) + " Pakistan time" } : null}
      requestChange={requestEmailChangeAction}
      cancelChange={cancelEmailChangeAction}
      sendReset={sendPasswordResetAction}
    />
  ) : null;
  const account = team ? <TeamAccount name={shell.viewer.name} email={shell.viewer.email} views={shell.viewer.views} editable={Boolean(shell.userId)} labels={shell.viewer.viewLabels} signIn={signIn} emailChanged={emailChanged} /> : null;
  // Launch gate (lib/app/launch-flags): Coming soon for students; teachers and the team still get their account.
  if (!majlisOpen) {
    return (
      <AppShell viewer={shell.viewer} activeId="account" forcedView={shell.view}>
        {account ?? <ComingSoon feature="majlis" />}
      </AppShell>
    );
  }
  const actor = await majlisActor();
  return (
    <AppShell viewer={shell.viewer} activeId="account" forcedView={shell.view}>
      {account && <div className="mb-10">{account}</div>}
      {!actor?.userId || actor.sanctions.banned ? (
        <MajlisClosed banned={Boolean(actor?.sanctions.banned)} />
      ) : (
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {!team && (
            <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline">
              <ArrowLeftIcon className="size-4" aria-hidden="true" /> My account
            </Link>
          )}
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

/** Roles shown on the account page: the views the server granted, minus the learner ones. */
const roleLabels = (views: AppView[], labels?: ViewLabels) => views.filter((view) => view !== "student" && view !== "sponsor").map((view) => viewLabel(view, labels));

function TeamAccount({ name, email, views, editable, labels, signIn, emailChanged }: { name: string; email: string; views: AppView[]; editable: boolean; labels?: ViewLabels; signIn?: React.ReactNode; emailChanged?: boolean }) {
  const roles = roleLabels(views, labels);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">My account</h1>
        <p className="text-base text-muted-foreground">Your name, sign-in email and role.</p>
      </div>
      {emailChanged && (
        <p role="status" className="rounded-md bg-success-soft px-3 py-2 text-base text-success">
          Your sign-in email is now {email}. You were signed out on your other devices.
        </p>
      )}
      <Card className="flex flex-col gap-6">
        {editable ? (
          <AccountNameForm initial={name} max={ACCOUNT_NAME_MAX} save={saveAccountNameAction} />
        ) : (
          <dl>
            <Detail label="Name" value={name} />
          </dl>
        )}
        <dl className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
          <Detail label="Email" value={email || "Not set"} />
          <Detail label={roles.length > 1 ? "Roles" : "Role"} value={roles.join(", ") || "Member"} />
        </dl>
      </Card>
      {signIn && <Card className="flex flex-col gap-6">{signIn}</Card>}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-base font-semibold break-words">{value}</dd>
    </div>
  );
}
