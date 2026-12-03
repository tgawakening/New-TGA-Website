import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { SponsorDashboard } from "@/components/sponsor/sponsor-dashboard";
import { SponsorSkeleton } from "@/components/majlis/skeletons";
import { appShellFor } from "@/lib/majlis/shell";
import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsoredStudents } from "@/lib/sponsor/dashboard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your students | The Global Awakening" };

/* The sponsor dashboard. currentSponsor() (an active Sponsor role) runs
 * first; each student is then checked with canViewSponsoredProgress. */
export default async function SponsorPage() {
  const shell = await appShellFor(["sponsor"]);
  if (!shell) redirect("/login?next=/sponsor");
  // Launch gate (lib/app/launch-flags): students see Coming soon; staff and teachers the feature.
  if (!featureOpen("sponsor", shell.viewer.views)) {
    return (
      <AppShell viewer={shell.viewer} activeId="sponsor" forcedView="sponsor">
        <ComingSoon feature="sponsor" />
      </AppShell>
    );
  }
  const sponsor = await currentSponsor();
  if (!sponsor) notFound();
  return (
    <AppShell viewer={shell.viewer} activeId="sponsor" forcedView="sponsor">
      <Suspense fallback={<SponsorSkeleton />}>
        <Students userId={sponsor.userId} firstName={sponsor.name.split(/\s+/)[0] || sponsor.name} />
      </Suspense>
    </AppShell>
  );
}

async function Students({ userId, firstName }: { userId: string; firstName: string }) {
  return <SponsorDashboard firstName={firstName} students={await sponsoredStudents(userId)} basePath="/sponsor" />;
}
