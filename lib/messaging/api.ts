import "server-only";
import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { externalOrigin } from "@/lib/external-origin";
import { messagingActor } from "./access";
import { MessagingError } from "./messages";

export const idSchema = z.string().min(1).max(191);
export const sequenceSchema = z.string().regex(/^(0|[1-9]\d{0,18})$/).refine(value => BigInt(value) <= BigInt("9223372036854775807"));
export const limitSchema = z.coerce.number().int().min(1).max(100).default(30);

/** Reject cross-origin cookie writes and malformed bodies before touching data. */
export async function apiActor(request: Request, write = false) {
  if (write) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== externalOrigin(request)) throw new MessagingError("Invalid request origin.", 403);
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new MessagingError("Expected JSON.", 415);
  }
  const actor = await messagingActor();
  if (!actor) throw new MessagingError("Authentication required.", 401);
  return actor;
}
export async function jsonBody(request: Request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 65536) throw new MessagingError("Request too large.", 413);
  const text = await request.text();
  if (text.length > 65536) throw new MessagingError("Request too large.", 413);
  try { return JSON.parse(text) as unknown; } catch { throw new MessagingError("Invalid JSON.", 400); }
}
export function response(data: unknown, status = 200) { return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } }); }
export function failure(error: unknown) {
  if (error instanceof MessagingError) return response({ error: error.message }, error.status);
  if (error instanceof ZodError) return response({ error: "Invalid request." }, 400);
  console.error("[messaging] request failed", error);
  return response({ error: "Unable to complete request." }, 500);
}
