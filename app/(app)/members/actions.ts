"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { MajlisError, requireMember } from "@/lib/majlis/access";
import { openDm } from "@/lib/majlis/conversations";
import { saveProfile, setRestriction } from "@/lib/majlis/profiles";
import type { ProfileForm } from "@/lib/majlis/types";

/* Member actions. The member is resolved on the server for every call. */

const NOT_MEMBER = "The Majlis is open to enrolled students, teachers and the team.";

function message(error: unknown, where: string) {
  if (error instanceof MajlisError) return error.message;
  console.error(`[members] ${where} failed`, error instanceof Error ? error.name : "error");
  return "That didn't work. Please try again.";
}

export async function saveProfileAction(data: ProfileForm): Promise<string | null> {
  const actor = await requireMember();
  if (!actor) return NOT_MEMBER;
  try {
    await saveProfile(actor, data);
  } catch (error) {
    return message(error, "save profile");
  }
  revalidatePath("/members");
  return null;
}

export async function restrictAction(userId: string, kind: "BLOCK" | "MUTE", on: boolean): Promise<string | null> {
  const actor = await requireMember();
  if (!actor) return NOT_MEMBER;
  if (kind !== "BLOCK" && kind !== "MUTE") return "Choose block or mute.";
  try {
    await setRestriction(actor, userId, kind, Boolean(on));
  } catch (error) {
    return message(error, "restrict");
  }
  revalidatePath("/members");
  revalidatePath("/majlis", "layout");
  return null;
}

/** Open (or find) a DM with this member and go to it. */
export async function messageAction(userId: string): Promise<string | null> {
  const actor = await requireMember();
  if (!actor) return NOT_MEMBER;
  let id: string;
  try {
    id = await openDm(actor, userId);
  } catch (error) {
    return message(error, "open dm");
  }
  redirect(`/majlis/${id}`);
}
