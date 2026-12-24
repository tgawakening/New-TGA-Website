import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import {
  getSirahWorkspaceAccess,
  STAFF_ACTOR_LABELS,
} from "@/lib/auth/sirah-workspace";
import { SirahAdminShell } from "@/components/sirah/admin-shell";
import { SirahNotice } from "@/components/sirah/sirah-notice";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { Mushir } from "@/components/mushir/mushir";

/** Sīrah workspace shell (left nav, header, role badge). Renders inside the
 * installable-app provider from app/admin/sirah/layout.tsx; the (workspace)
 * route group keeps /admin/sirah/login outside this signed-in shell.
 * Each page still runs its own access check. */
export default async function SirahAdminLayout({ children }: { children: ReactNode }) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  const signedInAs = access.actor.email || STAFF_ACTOR_LABELS[access.actor.role];
  return (
    <main className="ga-admin-page" data-frame="app">
      <section className="ga-admin-page-section">
        <div className="ga-admin-container">
          <ViewerTimeZoneSync />
          <SirahNotice />
          <SirahAdminShell
            access={{
              role: access.role,
              // The role that actually acts: "Admin" for a delegated Admin.
              roleLabel: STAFF_ACTOR_LABELS[access.actor.role],
              canCreateDiscountCodes: access.canCreateDiscountCodes,
              canManageEnrolments: access.canManageEnrolments,
              canManageAccess: access.canManageAccess,
              canAssignReviewers: access.canAssignReviewers,
              canViewActivity: access.role === "SUPER_ADMIN",
              canEditCourseSettings: !access.readOnly,
            }}
            signedInAs={signedInAs}
          >
            {children}
          </SirahAdminShell>
          {/* Mushir, the help guide; the admin theme has no app tokens, so it carries its own. */}
          <Mushir island />
        </div>
      </section>
    </main>
  );
}
