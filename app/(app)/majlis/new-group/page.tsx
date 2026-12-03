import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/app/app-shell";
import { NewGroupForm } from "@/components/majlis/new-group-form";
import { majlisActor } from "@/lib/majlis/access";
import { mayModerate } from "@/lib/majlis/rules";
import { appShellFor } from "@/lib/majlis/shell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New group | The Majlis" };

/** Staff create groups by field, interest or class. */
export default async function NewGroupPage({ searchParams }: { searchParams: Promise<{ cohort?: string }> }) {
  const shell = await appShellFor(["super_admin", "manager", "community_lead"]);
  if (!shell) redirect("/login?next=/majlis/new-group");
  const actor = await majlisActor();
  if (!mayModerate(actor)) notFound();
  const cohorts = await prisma.sirahCohort.findMany({ select: { batchCode: true }, orderBy: { batchCode: "asc" } });
  // Arriving from a class's Discussion tab preselects that class.
  const requested = (await searchParams).cohort;
  const defaultCohort = cohorts.some((c) => c.batchCode === requested) ? requested! : "";
  return (
    <AppShell viewer={shell.viewer} activeId="majlis" forcedView={shell.view}>
      <NewGroupForm cohorts={cohorts.map((c) => c.batchCode)} defaultCohort={defaultCohort} />
    </AppShell>
  );
}
