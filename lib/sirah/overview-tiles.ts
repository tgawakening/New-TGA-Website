/**
 * The headline cards on the Sīrah Overview, in funnel order. `monthName` is
 * the current billing month (the 7th-based cycle from currentSirahBillingMonth),
 * so the month cards read "December paid" / "December pending" until
 * 7 January and "January …" from then. They count TGA's own (direct)
 * students only; referral-partner students are in the Partners section.
 * "Active students" is those with course access. "<month> pending" is every
 * paying student who owes the month, including those whose access has lapsed
 * for non-payment, so it matches the "<Month> pending" pills in the Students
 * list and is not a share of Active students. Its hint splits it into those
 * with an open staff "pay later" grant (also their own card) and those to chase.
 */
export type SirahOverviewTile = {
  label: string;
  value: number;
  hint: string;
  href: string | null;
};

export type SirahOverviewTileCounts = {
  total: number;
  active: number;
  paidThisMonth: number;
  pendingThisMonth: number;
  /** Of pendingThisMonth, those with an open "pay later" grant. */
  pendingGraceThisMonth: number;
  scholarships: number;
  needsReview: number;
};

export function sirahOverviewTiles(
  counts: SirahOverviewTileCounts,
  monthName: string,
  canViewStudents: boolean,
): SirahOverviewTile[] {
  return [
    { label: "Total registered", value: counts.total, hint: "All direct registrations", href: canViewStudents ? "/admin/sirah" : null },
    { label: "Active students", value: counts.active, hint: "Enrolled with course access", href: null },
    { label: `${monthName} paid`, value: counts.paidThisMonth, hint: `Active paying students covered for ${monthName}`, href: null },
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: sirahPendingSplitHint(counts, monthName), href: null },
    { label: "Paying later (granted)", value: counts.pendingGraceThisMonth, hint: `Owe ${monthName}, with LMS access granted until a set date`, href: canViewStudents ? "/admin/sirah?payment=GRACE_ACCESS" : null },
    { label: "Scholarships", value: counts.scholarships, hint: "On full scholarship", href: null },
    { label: "Needs attention", value: counts.needsReview, hint: "Receipts to review, checks or failures", href: canViewStudents ? "/admin/sirah/payments" : null },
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

/** The one-line caption under the cards. */
export const sirahOverviewReconcileCaption = (monthName: string) =>
  `TGA's own students (referral-partner students are under Partners). Active students are those with course access. ${monthName} pending counts every paying student who still owes ${monthName}, including those whose access has lapsed.`;
