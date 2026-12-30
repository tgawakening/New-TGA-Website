/**
 * Who has left the course, and why. The one definition of a "left" student,
 * used by the Overview counts, the Students / Payments lists, the "Reason for
 * leaving" section and the route behind it, and every pending / owed figure
 * (a student who has left owes nothing). Pure and client-safe. Display and
 * staff notes only: never read it for payment, billing or access.
 *
 * Ended = the enrolment is CANCELLED, or it was cancelled, the paid access has
 * since ended and the renewal sweep moved the enrolment back to PENDING.
 * Left = ended, unless staff marked the student STILL_CONTINUING: their card
 * subscription was cancelled after failed charges, but they are staying. Those
 * are in "Needs attention" instead, until the enrolment is active again.
 */
export const SIRAH_STILL_CONTINUING = "STILL_CONTINUING";

/** Ended enrolments, left or still continuing: who staff can record a type for. */
export function sirahEndedWhere(now: Date) {
  return {
    OR: [
      { enrolmentState: "CANCELLED" },
      {
        enrolmentState: "PENDING",
        cancelledAt: { not: null },
        // `not: null` also keeps this false, never NULL, when it is negated in
        // sirahNeedsAttentionWhere for an order with no access end date.
        accessEndsAt: { not: null, lt: now },
      },
    ],
  };
}

/** Students who have left. */
export function sirahLeftWhere(now: Date) {
  return {
    AND: [
      sirahEndedWhere(now),
      // `leftType: null` is spelled out: in SQL, "not STILL_CONTINUING" alone
      // would drop every order with no type.
      { OR: [{ leftType: null }, { leftType: { not: SIRAH_STILL_CONTINUING } }] },
    ],
  };
}

type EndedOrder = {
  enrolmentState: string;
  cancelledAt?: Date | string | null;
  accessEndsAt?: Date | string | null;
};

/** sirahLeftWhere for one loaded order. */
export function sirahHasLeft(order: EndedOrder & { leftType: string | null }, now: Date | string) {
  return sirahHasEnded(order, now) && order.leftType !== SIRAH_STILL_CONTINUING;
}

/**
 * Whether the payment pill reads "Left, nothing owed" in place of "Pending
 * payment". Only an unpaid order: a receipt awaiting review, a failed card or
 * a refund still shows its own state.
 */
export function sirahLeftNothingOwed(
  order: EndedOrder & { leftType: string | null; paymentState: string },
  now: Date | string,
) {
  return order.paymentState === "UNPAID" && sirahHasLeft(order, now);
}

/** sirahEndedWhere for one loaded order. */
export function sirahHasEnded(order: EndedOrder, now: Date | string) {
  if (order.enrolmentState === "CANCELLED") return true;
  return Boolean(
    order.enrolmentState === "PENDING" &&
      order.cancelledAt &&
      order.accessEndsAt &&
      new Date(order.accessEndsAt).getTime() < new Date(now).getTime(),
  );
}

/**
 * "Needs attention": a receipt to review (always, even if the student has
 * left), a processing / failed payment of a student who has not left, or an
 * ended enrolment marked still continuing, whatever its payment state.
 */
export function sirahNeedsAttentionWhere(now: Date) {
  return {
    OR: [
      { paymentState: "AWAITING_REVIEW" },
      { paymentState: { in: ["PROCESSING", "FAILED"] }, NOT: sirahLeftWhere(now) },
      { AND: [sirahEndedWhere(now), { leftType: SIRAH_STILL_CONTINUING }] },
    ],
  };
}

/**
 * Still continuing and owing: an ended enrolment marked STILL_CONTINUING whose
 * card payment failed, which finance counts as "Card declined"
 * (lib/sirah/register-sheet-rows.ts). One that has paid owes nothing.
 */
export function sirahContinuingOwesWhere(now: Date) {
  return {
    AND: [
      sirahEndedWhere(now),
      { leftType: SIRAH_STILL_CONTINUING, method: "STRIPE", paymentState: "FAILED" },
    ],
  };
}

/** sirahContinuingOwesWhere for one loaded order. */
export function sirahContinuingOwes(
  order: EndedOrder & { leftType: string | null; method: string | null; paymentState: string },
  now: Date | string,
) {
  return (
    sirahHasEnded(order, now) &&
    order.leftType === SIRAH_STILL_CONTINUING &&
    order.method === "STRIPE" &&
    order.paymentState === "FAILED"
  );
}

/** Why a student left, as recorded in SirahOrder.leftType. */
export const SIRAH_LEFT_TYPES = ["LEFT_BY_CHOICE", "CARD_FAILED", "REMOVED_BY_TGA", "OTHER"] as const;
/** Everything staff can record in SirahOrder.leftType. */
export const SIRAH_LEFT_CHOICES = [...SIRAH_LEFT_TYPES, SIRAH_STILL_CONTINUING] as const;
export type SirahLeftChoice = (typeof SIRAH_LEFT_CHOICES)[number];

/** Every left student is in exactly one of these: the recorded type, or, when
 * none is recorded, a failed Stripe payment (a guess, never saved) or nothing. */
export const SIRAH_LEFT_GROUPS = [...SIRAH_LEFT_TYPES, "CARD_FAILED_UNCONFIRMED", "NOT_MARKED"] as const;
export type SirahLeftGroup = (typeof SIRAH_LEFT_GROUPS)[number];

export const SIRAH_LEFT_LABELS: Record<SirahLeftGroup | SirahLeftChoice, string> = {
  LEFT_BY_CHOICE: "Left by choice",
  CARD_FAILED: "Card failed",
  REMOVED_BY_TGA: "Removed by TGA",
  OTHER: "Other",
  CARD_FAILED_UNCONFIRMED: "Card failed (not confirmed)",
  NOT_MARKED: "Not marked",
  STILL_CONTINUING: "Still continuing (card failed)",
};

/** The group of an order that has left. */
export function sirahLeftGroup(order: {
  leftType?: string | null;
  method: string | null;
  paymentState: string;
}): SirahLeftGroup {
  if (order.leftType)
    return SIRAH_LEFT_TYPES.find((type) => type === order.leftType) ?? "OTHER";
  return order.method === "STRIPE" && order.paymentState === "FAILED"
    ? "CARD_FAILED_UNCONFIRMED"
    : "NOT_MARKED";
}

/** What to show for an ended enrolment: still continuing, or why they left. */
export const sirahEndedStatus = (order: Parameters<typeof sirahLeftGroup>[0]) =>
  order.leftType === SIRAH_STILL_CONTINUING ? SIRAH_STILL_CONTINUING : sirahLeftGroup(order);

/** The Prisma form of sirahLeftGroup, for orders that have left. */
export function sirahLeftGroupWhere(group: SirahLeftGroup) {
  if (group === "CARD_FAILED_UNCONFIRMED")
    return { leftType: null, method: "STRIPE", paymentState: "FAILED" };
  if (group === "NOT_MARKED")
    return {
      leftType: null,
      // Spelled out rather than NOT { … }: in SQL that would drop orders with
      // no payment method.
      OR: [{ method: null }, { method: { not: "STRIPE" } }, { paymentState: { not: "FAILED" } }],
    };
  return { leftType: group };
}

export type SirahLeftBreakdown = Record<SirahLeftGroup, number>;

export function sirahLeftBreakdown(orders: Parameters<typeof sirahLeftGroup>[0][]): SirahLeftBreakdown {
  const counts = Object.fromEntries(SIRAH_LEFT_GROUPS.map((group) => [group, 0])) as SirahLeftBreakdown;
  for (const order of orders) counts[sirahLeftGroup(order)] += 1;
  return counts;
}

const hintLabels: Record<SirahLeftGroup, string> = {
  LEFT_BY_CHOICE: "by choice",
  CARD_FAILED: "card failed",
  REMOVED_BY_TGA: "removed by TGA",
  OTHER: "other",
  CARD_FAILED_UNCONFIRMED: "card failed (not confirmed)",
  NOT_MARKED: "not marked",
};

/** Under "Left students": "6 by choice, 3 card failed, 2 not marked". */
export function sirahLeftHint(counts: SirahLeftBreakdown) {
  return (
    SIRAH_LEFT_GROUPS.filter((group) => counts[group] > 0)
      .map((group) => `${counts[group].toLocaleString("en-GB")} ${hintLabels[group]}`)
      .join(", ") || "No one has left"
  );
}
