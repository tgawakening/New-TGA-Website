"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { REVIEW_LEAD_GRANT, REVIEW_LEAD_LABEL } from "@/lib/auth/review-lead-config";
import { confirmDialog } from "@/components/confirm-dialog";

type TeamRow = {
  id: string;
  email: string;
  fullName: string;
  role: "SIRAH_VIEWER" | "SIRAH_REVIEWER";
  roleLabel: string;
  /** A Manager who also holds the Review Lead role. */
  isReviewLead?: boolean;
  status: string;
  createdAt: string;
  /** Holds the Admin role (ADMIN_FULL grant). */
  isAdmin?: boolean;
  /** The signed-in caller's own account. */
  isSelf?: boolean;
};
type AdminRow = { userId: string; email: string; fullName: string; status: string; grantedAt: string };
type Change = "PROMOTE" | "DEMOTE" | "REVOKE" | "GRANT_REVIEW_LEAD" | "REVOKE_REVIEW_LEAD";
type AccessLogRow = {
  id: string;
  actor: string;
  action: "ADD_LEAD" | "PROMOTE" | "DEMOTE" | "REVOKE";
  targetEmail: string;
  fromRole: string | null;
  toRole: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
};
const roleName = (role: string | null) =>
  role === REVIEW_LEAD_GRANT ? REVIEW_LEAD_LABEL : role === "SIRAH_REVIEWER" ? "Manager" : role === "SIRAH_VIEWER" ? "Community Lead" : role || "none";
function describeChange(row: AccessLogRow) {
  if (row.action === "ADD_LEAD")
    return row.fromRole
      ? `Re-added (${roleName(row.toRole)}, ${row.fromStatus === "ACTIVE" ? "password reset" : "access restored"})`
      : "Added as Community Lead";
  if (row.action === "PROMOTE") return `Promoted: ${roleName(row.fromRole)} → ${roleName(row.toRole)}`;
  if (row.action === "DEMOTE") return `Demoted: ${roleName(row.fromRole)} → ${roleName(row.toRole)}`;
  return `Access revoked (${roleName(row.fromRole)})`;
}

const ROLE_SUMMARY = [
  {
    role: "Super Admin",
    who: "Environment admin login",
    can: "Everything. Only the Super Admin grants or removes the Admin role, issues refunds, deletes records permanently and removes recorded payments. Cannot be demoted or revoked.",
  },
  {
    role: "Admin",
    who: "Granted by the Super Admin to an existing account",
    can: "The same as the Super Admin across the admin panel, including managing Managers and Community Leads, except: granting or removing Admin, refunds, permanent record deletion and removing recorded payments. Cannot change their own access or another Admin's. Every action is recorded in the Activity log as Admin.",
  },
  {
    role: REVIEW_LEAD_LABEL,
    who: "A Manager given this role below",
    can: "Everything a Manager can do, plus: assign and reassign students to Managers and Community Leads, see everyone's reviewing, and review any student except their own account. They are not assigned students themselves.",
  },
  {
    role: "Manager",
    who: "SIRAH_REVIEWER",
    can: "Review and score the students assigned to them. Manage students, payments and reviews, scholarships, course group, live sessions, resources, notices, discount codes and custom links. Revenue totals, session cancellation/deletion and recording deletion are restricted to the Super Admin.",
  },
  {
    role: "Community Lead",
    who: "SIRAH_VIEWER",
    can: "Create live sessions, resources and announcements; view Overview and scholarship reviews; update course-group status. No Students list or revenue totals.",
  },
];

const CHANGE: Record<Change, { title: string; confirm: string; done: (name: string) => string; danger: boolean }> = {
  PROMOTE: { title: "Promote to Manager?", confirm: "Promote", done: (name) => `${name} is now a Manager.`, danger: false },
  DEMOTE: { title: "Demote to Community Lead?", confirm: "Demote", done: (name) => `${name} is now a Community Lead.`, danger: true },
  REVOKE: { title: "Revoke workspace access?", confirm: "Revoke access", done: (name) => `${name}'s access was revoked and their sessions ended.`, danger: true },
  GRANT_REVIEW_LEAD: { title: `Make ${REVIEW_LEAD_LABEL}?`, confirm: `Make ${REVIEW_LEAD_LABEL}`, done: (name) => `${name} is now a ${REVIEW_LEAD_LABEL}.`, danger: false },
  REVOKE_REVIEW_LEAD: { title: "Move to Manager?", confirm: "Move to Manager", done: (name) => `${name} is now a Manager.`, danger: true },
};
const confirmText: Record<Change, (row: TeamRow) => string> = {
  PROMOTE: (row) =>
    `Promote ${row.fullName} (${row.email}) to Manager? They will be able to approve payments, create discount codes and payment links.`,
  DEMOTE: (row) =>
    `Demote ${row.fullName} (${row.email}) from Manager to Community Lead? This applies immediately.`,
  GRANT_REVIEW_LEAD: (row) =>
    `Make ${row.fullName} (${row.email}) a ${REVIEW_LEAD_LABEL}? They keep everything they can do as a Manager, and can also assign students to reviewers, see everyone's reviewing and review any student but themselves. Students assigned to them become unassigned.`,
  REVOKE_REVIEW_LEAD: (row) =>
    `Move ${row.fullName} (${row.email}) back to Manager? They can then review only the students assigned to them. This applies immediately.`,
  REVOKE: (row) =>
    `Revoke all workspace access for ${row.fullName} (${row.email})? The account is suspended and signed out everywhere.`,
};

/** Super Admin and Admin (the API enforces this): manage Sīrah team access.
 * The Admin role itself: Super Admin only. */
export function SirahAdminAccess() {
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [canManageAdmins, setCanManageAdmins] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);
  const [changes, setChanges] = useState<AccessLogRow[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/sirah/access", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Could not load team accounts.");
      setRows(result.rows);
      setChanges(result.changes || []);
      setAdmins(result.admins || []);
      setCanManageAdmins(result.canManageAdmins === true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load team accounts.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function send(body: object) {
    const response = await fetch("/api/admin/sirah/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "The access change was refused.");
    return result;
  }

  async function change(row: TeamRow, action: Change) {
    if (
      !(await confirmDialog({
        title: CHANGE[action].title,
        message: confirmText[action](row),
        confirmLabel: CHANGE[action].confirm,
        tone: CHANGE[action].danger ? "danger" : "default",
      }))
    )
      return;
    setPending(`${row.id}:${action}`);
    setError("");
    setNotice("");
    try {
      await send({ action, userId: row.id });
      setNotice(CHANGE[action].done(row.fullName));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The access change was refused.");
    } finally {
      setPending("");
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const email = String(form.get("email") || "").trim();
    const fullName = String(form.get("fullName") || "").trim();
    if (
      !(await confirmDialog({
        title: "Create a Community Lead login?",
        message: `Create a Community Lead login for ${fullName} (${email})? If the account exists, its password is replaced and access restored.`,
        confirmLabel: "Create login",
      }))
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    setIssued(null);
    setCopied(false);
    try {
      const result = await send({ action: "ADD_LEAD", email, fullName });
      setIssued({ email: result.email, password: result.password });
      formEl.reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the account.");
    } finally {
      setBusy(false);
    }
  }

  async function grantAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const email = String(new FormData(formEl).get("adminEmail") || "").trim();
    if (
      !(await confirmDialog({
        title: "Grant the Admin role?",
        message: `Make ${email} an Admin? They get the same access as the Super Admin, except granting or removing Admin, refunds, permanent record deletion and removing recorded payments. Every action they take is recorded as Admin.`,
        confirmLabel: "Grant Admin",
      }))
    )
      return;
    setAdminBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await send({ action: "GRANT_ADMIN", email });
      setNotice(result.changed ? `${result.email} is now an Admin.` : `${result.email} is already an Admin.`);
      formEl.reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not grant Admin.");
    } finally {
      setAdminBusy(false);
    }
  }

  async function revokeAdmin(row: AdminRow) {
    if (
      !(await confirmDialog({
        title: "Remove the Admin role?",
        message: `Remove the Admin role from ${row.fullName} (${row.email})? This applies at once; their account and any Manager or Community Lead role stay as they are.`,
        confirmLabel: "Remove Admin",
        tone: "danger",
      }))
    )
      return;
    setPending(`${row.userId}:REVOKE_ADMIN`);
    setError("");
    setNotice("");
    try {
      await send({ action: "REVOKE_ADMIN", userId: row.userId });
      setNotice(`${row.fullName} is no longer an Admin.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove Admin.");
    } finally {
      setPending("");
    }
  }

  const labelStyle = { color: "var(--ai-fg-3d668f, #3d668f)" };
  return (
    <div className="ga-admin-shell">
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Super Admin and Admin</p>
            <h2>Access and roles</h2>
            <p>Who can use the Sīrah workspace, and what each role can do.</p>
          </div>
        </div>

        <div className="ga-admin-data-table">
          {ROLE_SUMMARY.map((item) => (
            <div key={item.role} className="ga-admin-table-row" style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem 1.5rem" }}>
              <div style={{ minWidth: "9rem" }}>
                <strong>{item.role}</strong>
                <p>{item.who}</p>
              </div>
              <div style={{ flex: "1 1 18rem", minWidth: 0 }}>
                <p>{item.can}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="ga-admin-workspace-head" style={{ marginTop: "2rem" }}>
          <div>
            <p className="ga-admin-kicker">{canManageAdmins ? "Super Admin only" : "Managed by the Super Admin"}</p>
            <h2 style={{ fontSize: "1.2rem" }}>Admins</h2>
            <p>
              Full access, except granting or removing Admin, refunds, permanent record deletion and removing recorded payments.
              {canManageAdmins ? " Grant it to an existing account: if the person has no account yet, ask them to sign in once first." : " Only the Super Admin can grant or remove it."}
            </p>
          </div>
        </div>
        {canManageAdmins && (
          <form className="ga-admin-filter-row ga-admin-field-grid" onSubmit={grantAdmin} aria-busy={adminBusy}>
            <label>
              <span className="ga-admin-label" style={labelStyle}>Account email</span>
              <input className="ga-admin-search" name="adminEmail" type="email" required maxLength={254} autoComplete="off" />
            </label>
            <div className="ga-admin-actions">
              <button className="ga-admin-primary-btn" type="submit" disabled={adminBusy}>
                {adminBusy ? "Granting…" : "Grant Admin"}
              </button>
            </div>
          </form>
        )}
        {rows !== null && admins.length === 0 && <p className="ga-admin-empty-state">No Admins yet.</p>}
        {admins.length > 0 && (
          <div className="ga-admin-data-table">
            {admins.map((row) => (
              <article key={row.userId} className="ga-admin-table-row" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem 1.25rem" }}>
                <div style={{ flex: "1 1 14rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>{row.fullName}</strong>
                  <p>{row.email}</p>
                </div>
                <div>
                  <span className={`ga-admin-status is-${row.status === "ACTIVE" ? "completed" : "cancelled"}`}>
                    {row.status === "ACTIVE" ? "Admin" : "Admin · account suspended"}
                  </span>
                  <p style={{ fontSize: "0.8rem" }}>Since {new Date(row.grantedAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}</p>
                </div>
                {canManageAdmins && (
                  <div className="ga-admin-actions ga-admin-actions-inline">
                    <button type="button" className="ga-admin-ghost-btn" style={{ color: "var(--ai-fg-a3332b, #a3332b)" }} disabled={!!pending} onClick={() => revokeAdmin(row)}>
                      {pending === `${row.userId}:REVOKE_ADMIN` ? "Removing…" : "Remove Admin"}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}

        <div className="ga-admin-workspace-head" style={{ marginTop: "2rem" }}>
          <div>
            <p className="ga-admin-kicker">Add a team member</p>
            <h2 style={{ fontSize: "1.2rem" }}>New Community Lead</h2>
            <p>New logins start as Community Lead; promote to Manager, then {REVIEW_LEAD_LABEL}, below.</p>
          </div>
        </div>
        <form className="ga-admin-filter-row ga-admin-field-grid" onSubmit={add} aria-busy={busy}>
          <label>
            <span className="ga-admin-label" style={labelStyle}>Full name</span>
            <input className="ga-admin-search" name="fullName" required minLength={2} maxLength={190} autoComplete="off" />
          </label>
          <label>
            <span className="ga-admin-label" style={labelStyle}>Login email</span>
            <input className="ga-admin-search" name="email" type="email" required maxLength={254} autoComplete="off" />
          </label>
          <div className="ga-admin-actions">
            <button className="ga-admin-primary-btn" type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create login"}
            </button>
          </div>
        </form>

        {issued && (
          <div className="ga-admin-row" role="status" style={{ marginTop: "1rem", display: "grid", gridTemplateColumns: "1fr", gap: "0.6rem" }}>
            <strong style={{ color: "var(--ai-fg-17324d, #17324d)" }}>Login ready for {issued.email}. Share this password privately; it is shown only once.</strong>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
              <code style={{ fontSize: "1rem", wordBreak: "break-all" }}>{issued.password}</code>
              <button
                type="button"
                className="ga-admin-outline-btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.password);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? "Copied" : "Copy password"}
              </button>
            </div>
          </div>
        )}
        {notice && <p className="ga-admin-row" role="status" style={{ marginTop: "1rem", display: "grid", gridTemplateColumns: "1fr" }}>{notice}</p>}
        {error && <p className="ga-admin-error-banner" role="alert" style={{ marginTop: "1rem" }}>{error}</p>}

        <div className="ga-admin-workspace-head" style={{ marginTop: "2rem" }}>
          <div>
            <p className="ga-admin-kicker">Team accounts</p>
            <h2 style={{ fontSize: "1.2rem" }}>{REVIEW_LEAD_LABEL}s, Managers and Community Leads</h2>
          </div>
        </div>
        {rows === null && !error && <p className="ga-admin-loading" role="status">Loading team accounts…</p>}
        {rows?.length === 0 && <p className="ga-admin-empty-state">No team accounts yet.</p>}
        {rows && rows.length > 0 && (
          <div className="ga-admin-data-table">
            {rows.map((row) => {
              const active = row.status === "ACTIVE";
              // An Admin may not change their own account or another Admin's (the API refuses it too).
              const locked = !canManageAdmins && (row.isSelf || row.isAdmin);
              return (
                <article key={row.id} className="ga-admin-table-row" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem 1.25rem" }}>
                  <div style={{ flex: "1 1 14rem", minWidth: 0, overflowWrap: "anywhere" }}>
                    <strong>{row.fullName}</strong>
                    <p>{row.email}</p>
                  </div>
                  <div>
                    <span className={`ga-admin-status is-${active ? (row.role === "SIRAH_REVIEWER" ? "completed" : "pending") : "cancelled"}`}>
                      {active ? row.roleLabel : `${row.roleLabel} · revoked`}
                    </span>
                    {row.isAdmin && <span className="ga-admin-status is-completed" style={{ marginLeft: "0.4rem" }}>Admin</span>}
                  </div>
                  <div className="ga-admin-actions ga-admin-actions-inline">
                    {locked && <span style={{ color: "var(--ai-fg-667c92, #667c92)" }}>{row.isSelf ? "Your own account" : "Holds Admin: only the Super Admin can change it"}</span>}
                    {!locked && active && row.role === "SIRAH_VIEWER" && (
                      <button type="button" className="ga-admin-outline-btn" disabled={!!pending} onClick={() => change(row, "PROMOTE")}>
                        {pending === `${row.id}:PROMOTE` ? "Promoting…" : "Promote to Manager"}
                      </button>
                    )}
                    {!locked && active && row.role === "SIRAH_REVIEWER" && (
                      <button type="button" className="ga-admin-outline-btn" disabled={!!pending} onClick={() => change(row, row.isReviewLead ? "REVOKE_REVIEW_LEAD" : "GRANT_REVIEW_LEAD")}>
                        {pending.startsWith(`${row.id}:`) && pending.endsWith("REVIEW_LEAD") ? "Saving…" : row.isReviewLead ? "Move to Manager" : `Make ${REVIEW_LEAD_LABEL}`}
                      </button>
                    )}
                    {!locked && active && row.role === "SIRAH_REVIEWER" && !row.isReviewLead && (
                      <button type="button" className="ga-admin-outline-btn" disabled={!!pending} onClick={() => change(row, "DEMOTE")}>
                        {pending === `${row.id}:DEMOTE` ? "Demoting…" : "Demote to Community Lead"}
                      </button>
                    )}
                    {!locked && active && (
                      <button type="button" className="ga-admin-ghost-btn" style={{ color: "var(--ai-fg-a3332b, #a3332b)" }} disabled={!!pending} onClick={() => change(row, "REVOKE")}>
                        {pending === `${row.id}:REVOKE` ? "Revoking…" : "Revoke access"}
                      </button>
                    )}
                    {!active && <span style={{ color: "var(--ai-fg-667c92, #667c92)" }}>Re-add as Community Lead to restore.</span>}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="ga-admin-workspace-head" style={{ marginTop: "2rem" }}>
          <div>
            <p className="ga-admin-kicker">Audit log</p>
            <h2 style={{ fontSize: "1.2rem" }}>Recent access changes</h2>
            <p>
              Who changed whose {REVIEW_LEAD_LABEL}, Manager or Community Lead access, and when. Newest first; this record cannot be edited. Admin grants and every other admin action are in the{" "}
              <a href="/admin/sirah/activity">Activity log</a>.
            </p>
          </div>
        </div>
        {rows !== null && changes.length === 0 && (
          <p className="ga-admin-empty-state">No access changes recorded yet.</p>
        )}
        {changes.length > 0 && (
          <div className="ga-admin-data-table">
            {changes.map((entry) => (
              <article
                key={entry.id}
                className="ga-admin-table-row"
                style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: "0.4rem 1.25rem" }}
              >
                <div style={{ flex: "1 1 16rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>{describeChange(entry)}</strong>
                  <p>{entry.targetEmail}</p>
                </div>
                <div style={{ flex: "0 1 14rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <p>By {entry.actor}</p>
                  <p>
                    {new Date(entry.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
