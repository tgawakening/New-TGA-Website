"use client";

import { useEffect, useState } from "react";
import { Button } from "./button";
import { isSignupHref, useRegistrationClosed } from "./registration-status";

export type EnrolAction = { href: string; label: string; onClick?: () => void };

/* Same rule as the live header: signed-in students go to their dashboard.
 * `action` replaces the default link (the Sīrah page passes its register
 * link with the visitor's country preselected, as the live header does). */
export function EnrolLink({
  block = false,
  action,
  href = "/seerah/register",
}: {
  block?: boolean;
  action?: EnrolAction;
  /** Default destination when no action is given (the preview passes its own). */
  href?: string;
}) {
  const [hasSession, setHasSession] = useState(false);
  const registrationClosed = useRegistrationClosed();

  useEffect(() => {
    const sync = () => setHasSession(document.cookie.includes("ga_session="));
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);

  const target = action?.href ?? href;
  // Registration closed: no signup link at all (an external page, such as
  // Gen-Mumin's own registration, is unaffected).
  if (!hasSession && registrationClosed && isSignupHref(target)) return null;

  return hasSession ? (
    <Button href="/dashboard" block={block}>
      Your dashboard
    </Button>
  ) : (
    <Button href={target} arrow block={block} onClick={action?.onClick}>
      {action?.label ?? "Enrol now"}
    </Button>
  );
}
