import "server-only";
import { MajlisError } from "./access";

/* Shared response helpers for the Majlis API routes. Errors never echo
 * internals: a MajlisError carries a plain message, anything else is logged
 * by name only and answered generically. */

export const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export function majlisErrorResponse(error: unknown, where: string) {
  if (error instanceof MajlisError) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  console.error(`[majlis] ${where} failed`, error instanceof Error ? error.name : "error");
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: NO_STORE });
}

export const notMember = () => Response.json({ error: "The Majlis is open to enrolled students, teachers and the team." }, { status: 403, headers: NO_STORE });
