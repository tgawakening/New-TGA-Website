import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/app-shell";
import { SponsorAdmin } from "@/components/sponsor/sponsor-admin";
import { appShellFor } from "@/lib/majlis/shell";
import { sponsorAdmin, sponsorAdminData } from "@/lib/sponsor/admin";
import { endAction, grantAction, linkAction, revokeAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sponsors | The Global Awakening" };

/** Sponsor administration: Super Admin and Manager only (a 404 for anyone else). */
export default async function SponsorsAdminPage() {
  const shell = await appShellFor(["super_admin", "manager"]);
  if (!shell) redirect("/login?next=/sponsors");
  const admin = await sponsorAdmin();
  if (!admin) notFound();
  const data = await sponsorAdminData(admin);
  return (
    <AppShell viewer={shell.viewer} activeId="sponsors" forcedView={shell.view}>
      <SponsorAdmin data={data} actions={{ grant: grantAction, revoke: revokeAction, link: linkAction, end: endAction }} />
    </AppShell>
  );
}
