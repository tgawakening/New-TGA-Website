import { sirahLeftHint, type SirahLeftBreakdown } from "./left-students";

/**
 * The headline cards on the Sīrah Overview, in funnel order. `monthName` is
 * the current billing month (the 7th-based cycle from currentSirahBillingMonth),
 * so the month cards read "December paid" / "December pending" until
 * 7 January and "January …" from then. They count TGA's own (direct)
 * students only; referral-partner students are in the Partners section.
 * "Active students" is those who can open the course now, by the classroom's
 * own rule. "<month> paid", "Paying later (granted)" and "Scholarships" count
 * only students in it, so with anyone whose month is due but whose access has
 * not lapsed yet (the days up to the grace day) they add up to it exactly:
 * sirahOverviewReconcileCaption writes the sum out. "<month> pending" is every
 * paying student who owes the month, with or without access, so it matches the
 * "<Month> pending" pills in the Students list and is not a share of Active
 * students. Its hint splits it into those with an open staff "pay later" grant
 * and those to chase; the card opens the Students list of those to chase.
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

export function sirahOverviewTiles(
  counts: SirahOverviewTileCounts,
  monthName: string,
  canViewStudents: boolean,
): SirahOverviewTile[] {
  return [
    { label: "Total registered", value: counts.total, hint: "All direct registrations", href: canViewStudents ? "/admin/sirah" : null },
    { label: "Active students", value: counts.withAccess, hint: "Can open the course now", href: null },
    { label: `${monthName} paid`, value: counts.accessPaid, hint: `Paid for ${monthName}, with course access`, href: null },
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: sirahPendingSplitHint(counts, monthName), href: canViewStudents ? "/admin/sirah?payment=MONTH_TO_CHASE" : null },
    { label: "Paying later (granted)", value: counts.accessPayLater, hint: "Not paid yet, with LMS access granted until a set date", href: canViewStudents ? "/admin/sirah?payment=GRACE_ACCESS" : null },
    { label: "Scholarships", value: counts.accessScholarships, hint: "On full scholarship, with course access", href: null },
    { label: "Needs attention", value: counts.needsReview, hint: "Receipts to review, checks or failures", href: canViewStudents ? "/admin/sirah/payments" : null },
    { label: "Left students", value: counts.left, hint: sirahLeftHint(counts.leftBreakdown), href: canViewStudents ? "/admin/sirah?enrolment=LEFT" : null },
  ];
}

/** Under "<month> pending": "55 owe December - 6 with a pay-later arrangement, 49 to chase". */
export function sirahPendingSplitHint(
  counts: Pick<SirahOverviewTileCounts, "pendingThisMonth" | "pendingGraceThisMonth">,
  monthName: string,
) {
  const arranged = Math.min(counts.pendingGraceThisMonth, counts.pendingThisMonth);
  const chase = counts.pendingThisMonth - arranged;
  return `${counts.pendingThisMonth.toLocaleString("en-GB")} owe ${monthName} - ${arranged.toLocaleString("en-GB")} with a pay-later arrangement, ${chase.toLocaleString("en-GB")} to chase`;
}

/** The reconciliation line under the cards. */
export function sirahOverviewReconcileCaption(
  counts: Omit<SirahOverviewTileCounts, "pendingThisMonth" | "pendingGraceThisMonth" | "needsReview" | "leftBreakdown">,
  monthName: string,
) {
  const n = (value: number) => value.toLocaleString("en-GB");
  const rest = counts.cancelledNotLeft
    ? `Locked out or cancelled ${n(counts.lockedOut + counts.cancelledNotLeft)} (${n(counts.lockedOut)} locked out, ${n(counts.cancelledNotLeft)} cancelled but not counted as left)`
    : `Locked out ${n(counts.lockedOut)}`;
  const due = counts.accessDue ? ` + ${monthName} due but access still open ${n(counts.accessDue)}` : "";
  return `Total ${n(counts.total)} = Active ${n(counts.withAccess)} + Left ${n(counts.left)} + ${rest}. ` +
    `Active ${n(counts.withAccess)} = ${monthName} paid ${n(counts.accessPaid)} + scholarships ${n(counts.accessScholarships)} + pay later ${n(counts.accessPayLater)}${due}.`;
}
