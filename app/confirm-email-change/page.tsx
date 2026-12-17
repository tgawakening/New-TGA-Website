import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { AuthShell } from "@/components/indigo/auth/auth-shell";
import s from "@/components/indigo/auth/login.module.css";
import { EMAIL_CHANGE_COOKIE } from "@/lib/auth/email-change-cookie";
import { EMAIL_CHANGE_MINUTES, findUsableEmailChange } from "@/services/account-email.service";
import { confirmEmailChangeAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Confirm your new sign-in email · Global Awakening",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const viewport: Viewport = { themeColor: "#141d33" };

const ERRORS: Record<string, string> = {
  invalid: "This link can no longer be used. Ask for a new one from My account.",
  in_use: "That email is now in use by another account, so the change was not made. Your sign-in email is unchanged.",
};

/** Hide most of the old address: whoever opens the new inbox sees only a hint of it. */
const hint = (email: string) => {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, name.length - 2)))}@${domain ?? ""}`;
};

export default async function ConfirmEmailChangePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const token = (await cookies()).get(EMAIL_CHANGE_COOKIE)?.value;
  const pending = await findUsableEmailChange(token);
  const error = ERRORS[(await searchParams).error || ""];

  if (!pending)
    return (
      <AuthShell labelledBy="email-change-title">
        <div role="status">
          <span className={`${s.stateIcon} ${s.stateIconWarn}`} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
          </span>
          <h1 id="email-change-title" className={s.cardTitle}>
            {error ? "The email was not changed" : token ? "This link has expired" : "Open the link from your email"}
          </h1>
          <p className={s.cardLede}>
            {error ??
              (token
                ? `Confirmation links work once and expire after ${EMAIL_CHANGE_MINUTES} minutes, and only the newest one works. Ask for a new link from My account.`
                : "To confirm a new sign-in email, open the link we sent to that address.")}
          </p>
          <div className={s.buttons}>
            <Link href="/account/profile" className={s.primary}>
              My account
            </Link>
            <Link href="/login" className={s.ghost}>
              Sign in
            </Link>
          </div>
        </div>
      </AuthShell>
    );

  return (
    <AuthShell labelledBy="email-change-title">
      <h1 id="email-change-title" className={s.cardTitle}>
        Confirm your new sign-in email
      </h1>
      <p className={s.cardLede}>
        Change the sign-in email of the account {hint(pending.oldEmail)} to <strong>{pending.newEmail}</strong>. After this you will sign in with {pending.newEmail} and your existing password, and you will be signed out on every other device.
      </p>
      <form action={confirmEmailChangeAction} className={s.form}>
        <div className={s.buttons}>
          <button type="submit" className={s.primary}>
            Confirm new email
          </button>
          <Link href="/" className={s.ghost}>
            Not now
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}
