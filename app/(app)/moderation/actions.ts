"use server";

import { revalidatePath } from "next/cache";
import { MajlisError, majlisActor } from "@/lib/majlis/access";
import { liftSanctions, moderate } from "@/lib/majlis/moderation";

/* Moderation actions. The moderator is resolved on the server; moderate()
 * and liftSanctions() refuse anyone who is not staff. */

async function guarded(where: string, fn: (actor: NonNullable<Awaited<ReturnType<typeof majlisActor>>>) => Promise<void>): Promise<string | null> {
  const actor = await majlisActor();
  if (!actor?.staff) return "Not available.";
  try {
    await fn(actor);
  } catch (error) {
    if (error instanceof MajlisError) return error.message;
    console.error(`[moderation] ${where} failed`, error instanceof Error ? error.name : "error");
    return "That didn't work. Please try again.";
  }
  revalidatePath("/moderation");
  return null;
}

export async function moderateAction(input: { reportId: string; action: string; hours?: number; reason?: string }) {
  return guarded("moderate", (actor) => moderate(actor, input));
}

export async function liftAction(principalId: string) {
  return guarded("lift", (actor) => liftSanctions(actor, principalId));
}
