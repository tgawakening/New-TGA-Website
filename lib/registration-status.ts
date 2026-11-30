import "server-only";

/** Public registration switch, read from REGISTRATION_CLOSED at request time
 * so it can be flipped in the hosting dashboard without a code change.
 * Only the exact value "true" (any case, surrounding spaces ignored) closes
 * registration; unset, blank, "false" or anything else keeps it open. */
export function isRegistrationClosed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REGISTRATION_CLOSED?.trim().toLowerCase() === "true";
}
