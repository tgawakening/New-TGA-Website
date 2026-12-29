import type { CSSProperties } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { IndigoLoginForm } from "@/components/indigo/auth/login-form";
import s from "@/components/indigo/auth/login.module.css";
import { Experience } from "@/components/indigo/motion/experience";
import { Mushir } from "@/components/mushir/mushir";
import { Wordmark } from "@/components/indigo/nav";
import { SirahNotice } from "@/components/sirah/sirah-notice";
import { loginErrorMessage } from "@/lib/auth/login-next";
import { getCurrentUser } from "@/lib/auth/session";
import { isRegistrationClosed } from "@/lib/registration-status";
import { DATABASE_UNAVAILABLE_MESSAGE, isDatabaseUnavailable } from "@/lib/db-errors";
import { indigoFontVariables } from "@/lib/fonts";
import "@/styles/indigo-motion.css";

export const metadata: Metadata = { title: "Sign in | Global Awakening" };
export const viewport: Viewport = { themeColor: "#141d33" };

const i = (n: number) => ({ "--i": n }) as CSSProperties;

// True only for a same-site return to a saved Sirah booking (?order=...).
function isUnfinishedRegistration(next: string | string[] | undefined) {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//")) return false;
  const url = new URL(next, "https://local.invalid");
  return url.pathname === "/seerah/register" && Boolean(url.searchParams.get("order"));
}

/* If the database is unreachable, still render the page (with a notice)
 * instead of crashing on the existing-session check. */
async function currentUserOrUnavailable() {
  try {
    return { user: await getCurrentUser(), unavailable: false };
  } catch (error) {
    if (!isDatabaseUnavailable(error)) throw error;
    console.error("[login] database unavailable", error);
    return { user: null, unavailable: true };
  }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; reset?: string; error?: string | string[]; "email-changed"?: string }>;
}) {
  const { user, unavailable } = await currentUserOrUnavailable();
  const params = await searchParams;
  const teacherEntry = params.next === "/seerah/classroom/teaching";
  if (user) redirect(teacherEntry ? "/seerah/classroom/teaching" : "/dashboard");
  const finishing = isUnfinishedRegistration(params.next);
  const passwordReset = params.reset === "1";
  const emailChanged = params["email-changed"] === "1";
  const registrationOpen = !isRegistrationClosed();

  return (
    <div className={`${s.page} ${s.solo} ${s.compact} ${indigoFontVariables}`} data-experience="">
      <header className={s.top}>
        <Link href="/" className={s.back}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          Back to the site
        </Link>
      </header>

      {/* One card, centred both ways on the navy ground. */}
      <main className={s.split}>
        <section className={s.panel} aria-labelledby="signin-title" data-rise="" style={i(1)}>
          <div className={s.card}>
            <div className={s.cardMark}>
              <Wordmark href="/" />
            </div>
            {/* Operational notice from SIRAH_NOTICE (renders nothing when unset). */}
            <SirahNotice />
            <h1 id="signin-title" className={s.cardTitle}>
              {teacherEntry ? "Sign in to the teacher portal" : finishing ? "Sign in to continue" : "Sign in to your student dashboard"}
            </h1>
            <p className={s.cardLede}>
              {finishing
                ? "Your booking is saved. Sign in with the email and password you registered with to go straight back and complete your payment."
                : "Use the email and password you created when you registered."}
            </p>
            {unavailable ? (
              <p role="status" className={s.status}>
                {DATABASE_UNAVAILABLE_MESSAGE}
              </p>
            ) : passwordReset ? (
              <p role="status" className={s.status}>
                Your password has been changed. Sign in with the new one.
              </p>
            ) : emailChanged ? (
              <p role="status" className={s.status}>
                Your sign-in email has been changed. Sign in with the new email and your existing password.
              </p>
            ) : null}
            <IndigoLoginForm teacherEntry={teacherEntry} registrationOpen={registrationOpen} initialError={unavailable ? null : loginErrorMessage(params.error)} />
            <div className={s.links}>
              <Link href="/forgot-password">Forgot password?</Link>
              {!teacherEntry && <>{registrationOpen && <span>
                No account yet? <Link href="/seerah/register">Create your registration</Link>
              </span>}
              {/* Teachers / hosts: sign in, then land in the teacher portal. */}
              <span>
                Teaching a session? <Link href="/login?next=/seerah/classroom/teaching">Teacher portal sign in</Link>
              </span></>}
            </div>
          </div>
        </section>
      </main>
      <Experience />
      {/* Mushir for visitors: public, guided help with signing in (no model, no account data). */}
      <Mushir guest island />
    </div>
  );
}
