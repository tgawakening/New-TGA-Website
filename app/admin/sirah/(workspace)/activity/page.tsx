import Link from "next/link";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { ACTIVITY_ROLES, listAdminActivity, type ActivityRoleFilter } from "@/lib/audit/admin-log";

export const dynamic = "force-dynamic";

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  REVIEW_LEAD: REVIEW_LEAD_LABEL,
  MANAGER: "Manager",
  COMMUNITY_LEAD: "Community Lead",
  LEGACY: "Not recorded (older entries)",
};
const ROLE_TONE: Record<string, string> = {
  SUPER_ADMIN: "completed",
  ADMIN: "pending",
  REVIEW_LEAD: "pending",
  MANAGER: "pending",
  COMMUNITY_LEAD: "pending",
};

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const day = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : undefined);
const nextDay = (date: Date | undefined) => (date ? new Date(date.getTime() + 24 * 60 * 60 * 1000) : undefined);

/** Activity log: every recorded admin action, filterable by actor, role,
 * action and date, so any change can be traced to the Super Admin, an Admin,
 * a Manager or a Community Lead. Full admins (Super Admin and Admin) only.
 * Read-only: the log cannot be edited from here or anywhere else. */
export default async function SirahActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN") redirect("/admin/sirah/overview");

  const params = await searchParams;
  const actor = one(params.actor).trim().slice(0, 320);
  const roleParam = one(params.role);
  const role = (ACTIVITY_ROLES as readonly string[]).includes(roleParam) ? (roleParam as ActivityRoleFilter) : undefined;
  const action = one(params.action).trim().slice(0, 48);
  const fromText = one(params.from);
  const toText = one(params.to);
  const page = Number(one(params.page)) || 1;
  const data = await listAdminActivity({ actor: actor || undefined, role, action: action || undefined, from: day(fromText), to: nextDay(day(toText)), page });

  const query = (target: number) => {
    const q = new URLSearchParams();
    if (actor) q.set("actor", actor);
    if (role) q.set("role", role);
    if (action) q.set("action", action);
    if (day(fromText)) q.set("from", fromText);
    if (day(toText)) q.set("to", toText);
    q.set("page", String(target));
    return `/admin/sirah/activity?${q.toString()}`;
  };
  const labelStyle = { color: "var(--ai-fg-3d668f, #3d668f)" };

  return (
    <div className="ga-admin-shell">
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Audit trail</p>
            <h2>Activity log</h2>
            <p>Every recorded admin action: who did it, in which role, to what, and when. Newest first; entries cannot be edited or deleted.</p>
          </div>
        </div>

        <form method="get" action="/admin/sirah/activity" className="ga-admin-filter-row ga-admin-field-grid">
          <label>
            <span className="ga-admin-label" style={labelStyle}>Actor (email or id)</span>
            <input className="ga-admin-search" name="actor" defaultValue={actor} maxLength={320} autoComplete="off" />
          </label>
          <label>
            <span className="ga-admin-label" style={labelStyle}>Role</span>
            <select className="ga-admin-search" name="role" defaultValue={role ?? ""}>
              <option value="">Any role</option>
              {ACTIVITY_ROLES.map((value) => (
                <option key={value} value={value}>{ROLE_LABEL[value]}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="ga-admin-label" style={labelStyle}>Action</span>
            <select className="ga-admin-search" name="action" defaultValue={action}>
              <option value="">Any action</option>
              {data.actions.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="ga-admin-label" style={labelStyle}>From (UTC)</span>
            <input className="ga-admin-search" type="date" name="from" defaultValue={day(fromText) ? fromText : ""} />
          </label>
          <label>
            <span className="ga-admin-label" style={labelStyle}>To (UTC, inclusive)</span>
            <input className="ga-admin-search" type="date" name="to" defaultValue={day(toText) ? toText : ""} />
          </label>
          <div className="ga-admin-actions">
            <button className="ga-admin-primary-btn" type="submit">Filter</button>
            <Link className="ga-admin-outline-btn" href="/admin/sirah/activity">Clear</Link>
          </div>
        </form>

        <p style={{ margin: "1rem 0" }}>
          {data.total === 0 ? "No matching entries." : `${data.total} matching ${data.total === 1 ? "entry" : "entries"} · page ${data.page} of ${data.pages}`}
        </p>

        {data.rows.length > 0 && (
          <div className="ga-admin-data-table">
            {data.rows.map((row) => (
              <article
                key={row.id}
                className="ga-admin-table-row"
                style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: "0.4rem 1.25rem" }}
              >
                <div style={{ flex: "1 1 18rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>{row.action}</strong>
                  <p>
                    {row.targetType}: {row.targetId}
                  </p>
                  {row.details && (
                    <p style={{ fontSize: "0.85rem", color: "var(--ai-fg-667c92, #667c92)" }}>{row.details}</p>
                  )}
                </div>
                <div style={{ flex: "0 1 18rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <p>
                    <span className={`ga-admin-status is-${ROLE_TONE[row.actorRole ?? ""] ?? "cancelled"}`}>
                      {row.actorRole ? ROLE_LABEL[row.actorRole] ?? row.actorRole : "Role not recorded"}
                    </span>
                  </p>
                  <p>{row.actorEmail ?? row.actorLabel}</p>
                  {row.actorId && <p style={{ fontSize: "0.8rem", color: "var(--ai-fg-667c92, #667c92)" }}>id {row.actorId}</p>}
                  <p>
                    <time dateTime={row.at}>{new Date(row.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" })} UTC</time>
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}

        {data.pages > 1 && (
          <div className="ga-admin-actions" style={{ marginTop: "1rem" }}>
            {data.page > 1 && <Link className="ga-admin-outline-btn" href={query(data.page - 1)}>Newer</Link>}
            {data.page < data.pages && <Link className="ga-admin-outline-btn" href={query(data.page + 1)}>Older</Link>}
          </div>
        )}
      </section>
    </div>
  );
}
