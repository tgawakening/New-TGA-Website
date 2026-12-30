/**
 * Whose place is closed, and why. Pure and client-safe. Display and staff
 * notes only: never read it for payment, billing or access.
 *
 * Two separate questions:
 * - Closed (sirahIsClosed): the enrolment or its subscription was cancelled,
 *   even if paid time remains. The Overview and the Students list put every
 *   closed student in exactly one bucket, Left or Cancelled, by the recorded
 *   reason (sirahClosedBucket), and staff can record a reason for them.
 * - Ended with nothing owed (sirahHasLeft): the enrolment is CANCELLED, or it
 *   was cancelled, the paid access has since ended and the renewal sweep moved
 *   the enrolment back to PENDING; unless staff marked the student
 *   STILL_CONTINUING (card subscription cancelled after failed charges, but
 *   staying). Every pending / owed figure uses this one, whatever the bucket.
 */
export const SIRAH_STILL_CONTINUING = "STILL_CONTINUING";

/** Ended enrolments, left or still continuing. */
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

/** Ended and owing nothing: for owed figures, not the Overview's Left card. */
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

/** Every closed student not marked still continuing is in exactly one of these: the recorded type, or, when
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

/** Why a closed order that is not still continuing was closed. */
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

/** The Prisma form of sirahLeftGroup, for closed orders. */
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

/* ---------- Closed places: Left or Cancelled ---------- */

/** Everything sirahEndedStatus can return: one per closed student. */
export const SIRAH_CLOSED_GROUPS = [...SIRAH_LEFT_GROUPS, SIRAH_STILL_CONTINUING] as const;
export type SirahClosedGroup = (typeof SIRAH_CLOSED_GROUPS)[number];

/** Cancelled = the card payment kept failing. Every other group is Left. A
 * failed card with no reason recorded is here too, until staff confirm it. */
export const SIRAH_CANCELLED_GROUPS = ["CARD_FAILED", "CARD_FAILED_UNCONFIRMED", SIRAH_STILL_CONTINUING] as const satisfies readonly SirahClosedGroup[];
export const SIRAH_LEFT_BUCKET_GROUPS = ["LEFT_BY_CHOICE", "REMOVED_BY_TGA", "OTHER", "NOT_MARKED"] as const satisfies readonly SirahClosedGroup[];

/** Cancelled enrolment, or cancelled subscription, with or without paid time left. */
export function sirahIsClosed(order: Pick<EndedOrder, "enrolmentState" | "cancelledAt">) {
  return order.enrolmentState === "CANCELLED" || Boolean(order.cancelledAt);
}
export const SIRAH_CLOSED = { OR: [{ enrolmentState: "CANCELLED" }, { cancelledAt: { not: null } }] };

/** Which Overview card a closed order is in. */
export function sirahClosedBucket(order: Parameters<typeof sirahLeftGroup>[0]): "LEFT" | "CANCELLED" {
  const status = sirahEndedStatus(order);
  return SIRAH_CANCELLED_GROUPS.some((group) => group === status) ? "CANCELLED" : "LEFT";
}

/** Enrolment filter values of the Students list that are not enrolment states. */
export const SIRAH_CLOSED_FILTERS = {
  LEFT: "Left (chose to stop)",
  CARD_CANCELLED: "Cancelled (payment kept failing)",
  REASON_TO_SET: "Closed, reason not set",
} as const;
export type SirahClosedFilter = keyof typeof SIRAH_CLOSED_FILTERS;

export const sirahClosedFilter = (value: string | null | undefined) =>
  (Object.keys(SIRAH_CLOSED_FILTERS) as SirahClosedFilter[]).find((key) => key === value);

/** The Prisma form of sirahClosedBucket, and of "no reason recorded yet". */
export function sirahClosedWhere(filter: SirahClosedFilter) {
  const failed = ["CARD_FAILED", SIRAH_STILL_CONTINUING];
  return {
    AND: [
      SIRAH_CLOSED,
      filter === "REASON_TO_SET"
        ? { leftType: null }
        : filter === "CARD_CANCELLED"
          ? { OR: [{ leftType: { in: failed } }, sirahLeftGroupWhere("CARD_FAILED_UNCONFIRMED")] }
          : { OR: [{ leftType: { not: null, notIn: failed } }, sirahLeftGroupWhere("NOT_MARKED")] },
    ],
  };
}

export type SirahClosedBreakdown = Record<SirahClosedGroup, number>;

export function sirahClosedBreakdown(orders: Parameters<typeof sirahLeftGroup>[0][]): SirahClosedBreakdown {
  const counts = Object.fromEntries(SIRAH_CLOSED_GROUPS.map((group) => [group, 0])) as SirahClosedBreakdown;
  for (const order of orders) counts[sirahEndedStatus(order)] += 1;
  return counts;
}

const hintLabels: Record<SirahClosedGroup, string> = {
  LEFT_BY_CHOICE: "by choice",
  CARD_FAILED: "card failed",
  REMOVED_BY_TGA: "removed by TGA",
  OTHER: "other",
  CARD_FAILED_UNCONFIRMED: "card failed (not confirmed)",
  NOT_MARKED: "not marked",
  STILL_CONTINUING: "still continuing",
};

/** Inside the Left and Cancelled cards: "6 by choice, 2 not marked". */
export function sirahClosedHint(counts: SirahClosedBreakdown, groups: readonly SirahClosedGroup[]) {
  return groups
    .filter((group) => counts[group] > 0)
    .map((group) => `${counts[group].toLocaleString("en-GB")} ${hintLabels[group]}`)
    .join(", ");
}
