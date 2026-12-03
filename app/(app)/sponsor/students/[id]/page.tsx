import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { ComingSoon } from "@/components/app/coming-soon";
import { featureOpen } from "@/lib/app/launch-flags";
import { SponsoredStudentView } from "@/components/sponsor/sponsored-student-view";
import { SponsorSkeleton } from "@/components/majlis/skeletons";
import { appShellFor } from "@/lib/majlis/shell";
import { currentSponsor } from "@/lib/sponsor/policy";
import { sponsoredStudent } from "@/lib/sponsor/dashboard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Student progress | The Global Awakening" };

/* One sponsored student. canViewSponsoredProgress runs inside
 * sponsoredStudent() before anything about the student is read; a student
 * the sponsor does not sponsor is a 404. */
export default async function SponsoredStudentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ task?: string }> }) {
  const [{ id }, { task }] = await Promise.all([params, searchParams]);
  const shell = await appShellFor(["sponsor"]);
  if (!shell) redirect(`/login?next=/sponsor/students/${encodeURIComponent(id)}`);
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
        <Student sponsorUserId={sponsor.userId} studentId={id} taskId={task && /^[A-Za-z0-9_-]{1,191}$/.test(task) ? task : null} />
      </Suspense>
    </AppShell>
  );
}

async function Student({ sponsorUserId, studentId, taskId }: { sponsorUserId: string; studentId: string; taskId: string | null }) {
  const data = await sponsoredStudent(sponsorUserId, studentId, taskId);
  if (!data) notFound();
  return <SponsoredStudentView data={data} basePath="/sponsor" />;
}
