import { redirect } from "next/navigation";
import { AdminCourseHome } from "@/components/admin/admin-course-home";
import AdminDashboard from "@/components/admin/admin-dashboard";
import AdminLogin from "@/components/admin/admin-login";
import { resolveAdminActor } from "@/lib/auth/admin-actor";
import { getSirahWorkspaceAccess, STAFF_ACTOR_LABELS } from "@/lib/auth/sirah-workspace";
import {
  getAdminDashboardSnapshot,
  getAdminNotifications,
} from "@/services/admin.service";
import {
  processDueManualSubscriptions,
  reconcileMissingStripeSubscriptions,
} from "@/services/payment.service";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ workspace?: string; tab?: string }>;
}) {
  // The env Super Admin or a delegated Admin (ADMIN_FULL grant).
  const admin = await resolveAdminActor();

  if (!admin) {
    if (await getSirahWorkspaceAccess()) redirect("/admin/sirah");
    return (
      <main className="ga-admin-page">
        <section className="ga-admin-page-section">
          <div className="ga-admin-container">
            <AdminLogin />
          </div>
        </section>
      </main>
    );
  }

  const params = await searchParams;
  if (params.workspace !== "overview") {
    return (
      <main className="ga-admin-page" data-frame="app">
        <section className="ga-admin-page-section">
          <div className="ga-admin-container">
            <AdminCourseHome
              roleLabel={STAFF_ACTOR_LABELS[admin.role]}
              signedInAs={admin.email ?? STAFF_ACTOR_LABELS[admin.role]}
            />
          </div>
        </section>
      </main>
    );
  }

  await processDueManualSubscriptions();
  await reconcileMissingStripeSubscriptions();

  const [data, notifications] = await Promise.all([
    getAdminDashboardSnapshot(),
    getAdminNotifications(),
  ]);

  return (
    <main className="ga-admin-page">
      <section className="ga-admin-page-section">
        <div className="ga-admin-container">
          <AdminDashboard
            data={data}
            adminEmail={admin.email ?? "Super Admin"}
            initialNotifications={notifications}
            initialTab={params.tab === "scholarships" || params.tab === "genmumin" ? params.tab : "home"}
          />
        </div>
      </section>
    </main>
  );
}
