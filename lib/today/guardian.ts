import "server-only";
import type { ClassroomClock } from "@/components/indigo/classroom/clock";
import { familyFixture } from "./fixtures";
import type { FamilyToday } from "./types";

/* PLACEHOLDER DATA SOURCE.
 * Guardian/parent accounts and their links to children are not modelled in
 * the database yet (no Guardian role, no guardian-child relation). Until a
 * later phase adds them, the Family view renders clearly labelled sample data,
 * and only for the Super Admin as a design preview. Replace the body of this
 * function with a real query once guardian links exist; the FamilyToday shape
 * is the contract the screen already renders. */
export const GUARDIAN_LINKS_MODELLED = false;

export async function loadFamilyToday(firstName: string, clock: ClassroomClock, now = new Date()): Promise<FamilyToday> {
  return { ...familyFixture(now, clock), firstName, placeholder: true };
}
