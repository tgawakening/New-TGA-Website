import { sirahLeftHint, type SirahLeftBreakdown } from "./left-students";

/**
 * The Sīrah Overview cards, in three tiers. `monthName` is the current billing
 * month (the 7th-based cycle from currentSirahBillingMonth), so the cards read
 * "December paid" until 7 January and "January paid" from then. They count
 * TGA's own (direct) students only; referral-partner students are in the
 * Partners section.
 *
 * - standing: every student in exactly one card, adding up to Total registered.
 * - coverage: the parts of Active (who can open the course now, by the
 *   classroom's own rule), adding up to it. Students whose month is due but
 *   whose access has not lapsed yet (the days up to the grace day) get their
 *   own card, shown only when there are any.
 * - action: the staff to-do list. The same students as above, so never part
 *   of a sum. "To chase" opens the Students list of exactly those students.
 */
export type SirahOverviewTile = {
  label: string;
  value: number;
  hint: string;
  href: string | null;
};

export type SirahOverviewTileCounts = {
  total: number;
  /** Students who can open the course now: the sum of the four access counts. */
  withAccess: number;
  accessPaid: number;
  accessScholarships: number;
  accessPayLater: number;
  /** The month is due, not paid and not granted, but access has not lapsed yet. */
  accessDue: number;
  /** Not cancelled, and cannot open the course. */
  lockedOut: number;
  /** Cancelled, but not counted as left. */
  cancelledNotLeft: number;
  pendingThisMonth: number;
  /** Of pendingThisMonth, those with an open "pay later" grant. */
  pendingGraceThisMonth: number;
  needsReview: number;
  /** Students who have left (lib/sirah/left-students.ts), and why. */
  left: number;
  leftBreakdown: SirahLeftBreakdown;
};

export type SirahOverviewTier = {
  title: string;
  tiles: SirahOverviewTile[];
  caption: string;
};

const n = (value: number) => value.toLocaleString("en-GB");

/** Owe the month, with no open "pay later" grant: the MONTH_TO_CHASE list. */
export function sirahToChase(counts: Pick<SirahOverviewTileCounts, "pendingThisMonth" | "pendingGraceThisMonth">) {
  return Math.max(0, counts.pendingThisMonth - counts.pendingGraceThisMonth);
}

export function sirahOverviewTiers(
  counts: SirahOverviewTileCounts,
  monthName: string,
  canViewStudents: boolean,
): { standing: SirahOverviewTier; coverage: SirahOverviewTier; action: SirahOverviewTier } {
  const link = (href: string) => (canViewStudents ? href : null);
  const coverage: SirahOverviewTile[] = [
    { label: `${monthName} paid`, value: counts.accessPaid, hint: `Money: ${monthName} is paid`, href: null },
    { label: "Scholarships", value: counts.accessScholarships, hint: "Money: full scholarship, nothing to pay", href: null },
    { label: "Pay-later granted", value: counts.accessPayLater, hint: "Money: not paid yet, access granted until a set date", href: link("/admin/sirah?payment=GRACE_ACCESS") },
  ];
  if (counts.accessDue)
    coverage.push({ label: `${monthName} due`, value: counts.accessDue, hint: "Money: not paid yet, access still open until the grace day", href: null });
  return {
    standing: {
      title: `Where our ${n(counts.total)} students stand`,
      tiles: [
        { label: "Total registered", value: counts.total, hint: "Every direct registration, whatever its status", href: link("/admin/sirah") },
        { label: "Active", value: counts.withAccess, hint: "Course access: can open the course now", href: null },
        { label: "Locked out", value: counts.lockedOut, hint: "Course access: closed, with a fee still to pay", href: null },
        { label: "Left", value: counts.left, hint: `No longer on the course: ${sirahLeftHint(counts.leftBreakdown)}`, href: link("/admin/sirah?enrolment=LEFT") },
        { label: "Cancelled, still in a paid period", value: counts.cancelledNotLeft, hint: "Enrolment cancelled but not left: paid time remaining, or marked still continuing", href: null },
      ],
      caption: `Every student is in exactly one group: ${[counts.withAccess, counts.left, counts.lockedOut, counts.cancelledNotLeft].map(n).join(" + ")} = ${n(counts.total)}.`,
    },
    coverage: {
      title: `How the ${n(counts.withAccess)} active are covered`,
      tiles: coverage,
      caption: `These ${coverage.length === 3 ? "three" : "four"} make up the ${n(counts.withAccess)} active: ${coverage.map((tile) => n(tile.value)).join(" + ")} = ${n(counts.withAccess)}.`,
    },
    action: {
      title: "Needs your action",
      tiles: [
        { label: "To chase", value: sirahToChase(counts), hint: `Money owed: ${monthName} not paid, and no pay-later arrangement`, href: link("/admin/sirah?payment=MONTH_TO_CHASE") },
        { label: "Receipts to review", value: counts.needsReview, hint: "Payments: a receipt to approve, or a failed or stuck payment", href: link("/admin/sirah/payments") },
      ],
      caption: "The same students, already counted above by their status. This is just your to-do list.",
    },
  };
}
