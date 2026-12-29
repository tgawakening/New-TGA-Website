/* Where a sign-in may send someone, and the sign-in errors carried in the URL.
 * Shared by the login form and /api/login, so it must stay free of server imports. */

export const DEFAULT_AFTER_LOGIN = "/dashboard";

/** A path on this site, or /dashboard. Never another origin or a script URL. */
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/")) return DEFAULT_AFTER_LOGIN;
  try {
    // The URL parser reads "//host", "/\host" and "/<tab>/host" as another host, as a browser does.
    const url = new URL(next, "https://local.invalid");
    if (url.origin !== "https://local.invalid" || url.pathname.startsWith("//")) return DEFAULT_AFTER_LOGIN;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return DEFAULT_AFTER_LOGIN;
  }
}

/** Shown after a plain (no-JavaScript) form sign-in fails: /login?error=<code>. */
const LOGIN_ERRORS = {
  credentials: "We couldn't sign you in. Check your email and password and try again.",
  unavailable: "We can't sign you in right now because our system is temporarily unavailable. Please try again in a few minutes.",
  failed: "Something went wrong while signing you in. Please try again.",
} as const;
export type LoginErrorCode = keyof typeof LOGIN_ERRORS;

export function loginErrorMessage(code: unknown): string | null {
  return typeof code === "string" && Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code as LoginErrorCode] : null;
}
