"use client";
import { createContext, useContext, type ReactNode } from "react";

/* Whether public registration is closed (REGISTRATION_CLOSED, read on the
 * server by IndigoRoot). Open by default, so a component rendered outside the
 * provider keeps today's behaviour. */
const RegistrationClosedContext = createContext(false);
export const RegistrationClosedProvider = RegistrationClosedContext.Provider;
export const useRegistrationClosed = () => useContext(RegistrationClosedContext);

/** Renders `children` (a signup call to action) only while registration is
 * open; `fallback` takes its place while closed. Usable from server pages. */
export function WhenRegistrationOpen({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return useRegistrationClosed() ? fallback : children;
}

/** True for a link to this site's signup page (/seerah/register, with or
 * without a query). External registration pages (Gen-Mumin) are not ours. */
export const isSignupHref = (href: string) => /^\/seerah\/register(?:[?#]|$)/.test(href);
