/**
 * Who has left, and who only has a payment problem. Pure and client-safe.
 * Display, counts and owed figures only: never read it for access or billing.
 *
 * Three things are kept apart:
 * - Payments stopped (sirahIsClosed): cancelledAt is set, or the enrolment is
 *   CANCELLED. On its own this says nothing about leaving: a student who has
 *   paid and still has access is Active with no future payments.
 * - A failed card (sirahCardFailed): Stripe gave up on the charges and
 *   cancelled the subscription. That is money owed, never leaving.
 * - Left (sirahHasLeft): staff recorded why they left, which always wins, or
 *   their access is over after a cancellation that no failed card explains.
 *
 * leftType CARD_FAILED and STILL_CONTINUING are payment reasons, not leaving.
 */
export const SIRAH_STILL_CONTINUING = "STILL_CONTINUING";

/** Reasons staff can record that mean the student has left. */
export const SIRAH_LEFT_TYPES = ["LEFT_BY_CHOICE", "REMOVED_BY_TGA", "NO_RESPONSE", "OTHER"] as const;
/** Everything staff can record in SirahOrder.leftType. */
export const SIRAH_LEFT_CHOICES = ["LEFT_BY_CHOICE", "CARD_FAILED", "REMOVED_BY_TGA", "NO_RESPONSE", "OTHER", SIRAH_STILL_CONTINUING] as const;
export type SirahLeftChoice = (typeof SIRAH_LEFT_CHOICES)[number];
const CARD_TYPES: string[] = ["CARD_FAILED", SIRAH_STILL_CONTINUING];

type ClosedOrder = { enrolmentState: string; cancelledAt?: Date | string | null };
type EndedOrder = ClosedOrder & { accessEndsAt?: Date | string | null };
type ReasonOrder = { leftType?: string | null; leftReason?: string | null; method: string | null; paymentState: string };
/** What sirahHasLeft reads: every caller must load all of it. */
export type SirahLeftOrder = EndedOrder & { leftType: string | null; leftReason: string | null; method: string | null; paymentState: string };

/** Payments stopped or enrolment cancelled: who staff can record a reason for. */
export function sirahIsClosed(order: ClosedOrder) {
  return order.enrolmentState === "CANCELLED" || Boolean(order.cancelledAt);
}
export const SIRAH_CLOSED = { OR: [{ enrolmentState: "CANCELLED" }, { cancelledAt: { not: null } }] };

/** Closed, and the access it paid for is over. */
export function sirahHasEnded(order: EndedOrder, now: Date | string) {
  if (order.enrolmentState === "CANCELLED") return true;
  if (!order.cancelledAt) return false;
  return order.enrolmentState === "PENDING" ||
    Boolean(order.accessEndsAt && new Date(order.accessEndsAt).getTime() <= new Date(now).getTime());
}

/* Every condition below that may be negated names NULL itself: in SQL a
 * comparison with an empty column is NULL, and NOT NULL is not true. */

/** sirahHasEnded, for Prisma. */
export function sirahEndedWhere(now: Date) {
  return {
    OR: [
      { enrolmentState: "CANCELLED" },
      {
        cancelledAt: { not: null },
        OR: [{ enrolmentState: "PENDING" }, { accessEndsAt: { not: null, lte: now } }],
      },
    ],
  };
}

/** Staff recorded why they left: a leaving type, or a written reason with no type. */
export function sirahMarkedLeft(order: Pick<ReasonOrder, "leftType" | "leftReason">) {
  return order.leftType ? !CARD_TYPES.includes(order.leftType) : Boolean(order.leftReason);
}
const MARKED_LEFT = {
  OR: [
    { leftType: { not: null, notIn: CARD_TYPES } },
    { leftType: null, leftReason: { not: null } },
  ],
};

/** A failed card explains the cancellation: staff said so, or no reason is
 * recorded and the Stripe payment is still marked failed (Stripe cancels a
 * subscription after repeated failures and the order keeps that state). */
export function sirahCardFailed(order: ReasonOrder) {
  if (order.leftType) return CARD_TYPES.includes(order.leftType);
  return !order.leftReason && order.method === "STRIPE" && order.paymentState === "FAILED";
}

export function sirahHasLeft(order: SirahLeftOrder, now: Date | string) {
  if (!sirahIsClosed(order)) return false;
  return sirahMarkedLeft(order) || (sirahHasEnded(order, now) && !sirahCardFailed(order));
}

/** sirahHasLeft, for Prisma. */
export function sirahLeftWhere(now: Date) {
  return {
    OR: [
      { AND: [SIRAH_CLOSED, MARKED_LEFT] },
      {
        AND: [
          sirahEndedWhere(now),
          { leftType: null, OR: [{ method: null }, { method: { not: "STRIPE" } }, { paymentState: { not: "FAILED" } }] },
        ],
      },
    ],
  };
}

/**
 * Whether the payment pill reads "Left, nothing owed" in place of "Pending
 * payment". Only an unpaid order: a receipt awaiting review, a failed card or
 * a refund still shows its own state, beside the "Left" label.
 */
export function sirahLeftNothingOwed(order: SirahLeftOrder, now: Date | string) {
  return order.paymentState === "UNPAID" && sirahHasLeft(order, now);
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

/** An ended enrolment that still owes, because its Stripe card failed. */
export function sirahCardFailedOwesWhere(now: Date) {
  return {
    AND: [
      sirahEndedWhere(now),
      { method: "STRIPE", paymentState: "FAILED" },
      { OR: [{ leftType: { not: null, in: CARD_TYPES } }, { leftType: null, leftReason: null }] },
    ],
  };
}

/** sirahCardFailedOwesWhere for one loaded order. */
export function sirahCardFailedOwes(order: EndedOrder & ReasonOrder, now: Date | string) {
  return sirahHasEnded(order, now) && sirahCardFailed(order) && order.method === "STRIPE" && order.paymentState === "FAILED";
}

/** Every student who has left is in exactly one of these. */
export const SIRAH_LEFT_GROUPS = [...SIRAH_LEFT_TYPES, "NOT_MARKED"] as const;
export type SirahLeftGroup = (typeof SIRAH_LEFT_GROUPS)[number];

export const SIRAH_LEFT_LABELS: Record<SirahLeftGroup | SirahLeftChoice | "CARD_FAILED_UNCONFIRMED", string> = {
  LEFT_BY_CHOICE: "Left by choice",
  CARD_FAILED: "Card failed",
  REMOVED_BY_TGA: "Removed by TGA",
  NO_RESPONSE: "Removed: no response after follow-ups",
  OTHER: "Other",
  CARD_FAILED_UNCONFIRMED: "Card failed (not confirmed)",
  NOT_MARKED: "Not marked",
  STILL_CONTINUING: "Still continuing (card failed)",
};

/** The group of a student who has left. A written reason with no type is OTHER. */
export function sirahLeftGroup(order: Pick<ReasonOrder, "leftType" | "leftReason">): SirahLeftGroup {
  if (order.leftType) return SIRAH_LEFT_TYPES.find((type) => type === order.leftType) ?? "OTHER";
  return order.leftReason ? "OTHER" : "NOT_MARKED";
}

/** What to show as the reason of a closed order. */
export function sirahClosedStatus(order: ReasonOrder) {
  if (!sirahCardFailed(order)) return sirahLeftGroup(order);
  return SIRAH_LEFT_CHOICES.find((type) => type === order.leftType) ?? "CARD_FAILED_UNCONFIRMED";
}

/** Enrolment filter values of the Students list that are not enrolment states:
 * the Overview's own cards (services/sirah-group.service.ts). */
export const SIRAH_STANDING_FILTERS = {
  LEFT: "Left",
  OWES_NO_ACCESS: "Pending (owes, no access)",
  REASON_TO_SET: "Left, reason not set",
  TO_CHECK: "No access, nothing owed",
} as const;
export type SirahStandingFilter = keyof typeof SIRAH_STANDING_FILTERS;

export const sirahStandingFilter = (value: string | null | undefined) =>
  (Object.keys(SIRAH_STANDING_FILTERS) as SirahStandingFilter[]).find((key) => key === value);

export type SirahLeftBreakdown = Record<SirahLeftGroup, number>;

export function sirahLeftBreakdown(orders: Parameters<typeof sirahLeftGroup>[0][]): SirahLeftBreakdown {
  const counts: SirahLeftBreakdown = { LEFT_BY_CHOICE: 0, REMOVED_BY_TGA: 0, NO_RESPONSE: 0, OTHER: 0, NOT_MARKED: 0 };
  for (const order of orders) counts[sirahLeftGroup(order)] += 1;
  return counts;
}

const hintLabels: Record<SirahLeftGroup, string> = {
  LEFT_BY_CHOICE: "by choice",
  REMOVED_BY_TGA: "removed by TGA",
  NO_RESPONSE: "no response",
  OTHER: "other",
  NOT_MARKED: "not marked",
};

/** Inside the Left card: "6 by choice, 2 not marked". */
export function sirahLeftHint(counts: SirahLeftBreakdown) {
  return SIRAH_LEFT_GROUPS.filter((group) => counts[group] > 0)
    .map((group) => `${counts[group].toLocaleString("en-GB")} ${hintLabels[group]}`)
    .join(", ");
}
