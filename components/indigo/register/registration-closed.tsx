"use client";
import { useEffect, useState, type ComponentProps } from "react";
import Link from "next/link";
import { Button } from "../button";
import { Wordmark } from "../nav";
import { liveLinks } from "../site-links";
import { RegisterPage } from "./register-page";
import s from "./register.module.css";
import c from "./registration-closed.module.css";

const CONTACT = "globalawakeningchannel@gmail.com";

/** /seerah/register while REGISTRATION_CLOSED is set. New signups see the
 * closed notice; an emailed payment link (#payment=…, which only the browser
 * can see) still opens the form so an existing booking can be paid. */
export function RegistrationClosedPage(props: ComponentProps<typeof RegisterPage>) {
  const [resuming, setResuming] = useState(false);
  useEffect(() => {
    // The hash is invisible to the server, so this can only be decided here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResuming(/(?:^#|&)payment=/.test(window.location.hash));
  }, []);
  if (resuming) return <RegisterPage {...props} />;

  const site = props.site ?? liveLinks;
  return (
    <div className={s.page}>
      <header className={s.header}>
        <Wordmark href={site.home} />
        <Link href={site.seerah} className={s.back}>
          <span aria-hidden="true">←</span> Back to course
        </Link>
      </header>
      <main className={s.main}>
        <section className={c.card} aria-labelledby="registration-closed-title">
          <span className={c.seal} aria-hidden="true" />
          <p className={c.eyebrow}>Sīrah: Beyond Chronology</p>
          <h1 id="registration-closed-title" className={c.title}>
            Registration is <em>currently closed</em>
          </h1>
          <p className={c.lede}>
            We are between cohorts, so we are not taking new registrations right now. Registration will reopen for the
            next intake, in shā’ Allāh.
          </p>
          <div className={c.actions}>
            <Button href={site.seerah} arrow>
              Explore the course
            </Button>
            <Button href={`mailto:${CONTACT}?subject=${encodeURIComponent("Sīrah registration")}`} variant="ghost">
              Ask about the next intake
            </Button>
          </div>
          <p className={c.note}>
            Already registered? <Link href="/login">Sign in to your student dashboard</Link> to continue or complete a
            payment.
          </p>
        </section>
      </main>
    </div>
  );
}
