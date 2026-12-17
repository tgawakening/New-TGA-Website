"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/* My account → sign-in email and password (teachers). Changing the email
 * needs the current password and a confirmation from the new address; the
 * password is reset with the usual emailed link. All checks are on the server. */

const input = "h-11 rounded-md border border-input bg-background px-3 text-base font-normal";
type Status = { kind: "ok" | "error"; text: string } | null;

function Notice({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p role={status.kind === "error" ? "alert" : "status"} className={cn("rounded-md px-3 py-2 text-base", status.kind === "error" ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
      {status.text}
    </p>
  );
}

export function AccountSignInForm({
  email,
  pending,
  requestChange,
  cancelChange,
  sendReset,
}: {
  email: string;
  /** An unconfirmed change waiting on its link, if any. */
  pending: { newEmail: string; expiresLabel: string } | null;
  requestChange: (input: { newEmail: string; currentPassword: string }) => Promise<{ ok: boolean; text: string }>;
  cancelChange: () => Promise<void>;
  sendReset: () => Promise<{ ok: boolean; text: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [newEmail, setNewEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [emailStatus, setEmailStatus] = React.useState<Status>(null);
  const [resetStatus, setResetStatus] = React.useState<Status>(null);
  const [busy, startTransition] = React.useTransition();

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="sign-in-email">
        <h2 id="sign-in-email" className="text-lg font-semibold">Sign-in email</h2>
        <p className="text-base">
          You sign in with <strong className="break-words">{email}</strong>.
        </p>
        {pending && (
          <div className="flex flex-col gap-2 rounded-md bg-muted px-3 py-2 text-base" role="status">
            <span>
              Waiting for confirmation from <strong className="break-words">{pending.newEmail}</strong> (link valid until {pending.expiresLabel}). Until it is confirmed, you keep signing in with your current email.
            </span>
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => startTransition(async () => { await cancelChange(); setEmailStatus({ kind: "ok", text: "Cancelled. The link no longer works." }); router.refresh(); })}
              >
                Cancel this change
              </Button>
            </div>
          </div>
        )}
        {!open ? (
          <div>
            <Button type="button" variant="secondary" onClick={() => { setOpen(true); setEmailStatus(null); }}>
              Change sign-in email
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              startTransition(async () => {
                const result = await requestChange({ newEmail, currentPassword: password });
                setPassword("");
                setEmailStatus({ kind: result.ok ? "ok" : "error", text: result.text });
                if (result.ok) {
                  setOpen(false);
                  setNewEmail("");
                  router.refresh();
                }
              });
            }}
          >
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              New email
              <input className={input} type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoComplete="email" maxLength={191} required />
            </label>
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              Current password
              <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={72} required />
              <span className="text-sm font-normal text-muted-foreground">
                To confirm it is you. We then email a link to the new address; the change happens only once it is confirmed. Your classes and earnings stay with your account.
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send confirmation link"}</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setPassword(""); }}>Cancel</Button>
            </div>
          </form>
        )}
        <Notice status={emailStatus} />
      </section>

      <section className="flex flex-col gap-3 border-t border-border pt-5" aria-labelledby="password">
        <h2 id="password" className="text-lg font-semibold">Password</h2>
        <p className="text-base text-muted-foreground">We email a reset link to your sign-in email, the same as Forgot password on the sign-in page.</p>
        <div>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => startTransition(async () => { const result = await sendReset(); setResetStatus({ kind: result.ok ? "ok" : "error", text: result.text }); })}
          >
            Email me a reset link
          </Button>
        </div>
        <Notice status={resetStatus} />
      </section>
    </div>
  );
}
