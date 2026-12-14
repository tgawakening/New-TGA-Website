/**
 * The headline cards on the Sīrah Overview, in funnel order. `monthName` is
 * the current billing month (the 7th-based cycle from currentSirahBillingMonth),
 * so the month cards read "December paid" / "December pending" until
 * 7 January and "January …" from then. They count TGA's own (direct)
 * students only; referral-partner students are in the Partners section.
 * The figures reconcile:
 * Active students = <month> paid + <month> pending + Scholarships.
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
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: `Active paying students who still owe ${monthName}`, href: null },
    { label: "Scholarships", value: counts.scholarships, hint: "On full scholarship", href: null },
    { label: "Needs attention", value: counts.needsReview, hint: "Receipts to review, checks or failures", href: canViewStudents ? "/admin/sirah/payments" : null },
  ];
}

/** The one-line caption under the cards. */
export const sirahOverviewReconcileCaption = (monthName: string) =>
  `TGA's own students (referral-partner students are under Partners): Active students = ${monthName} paid + ${monthName} pending + scholarships.`;
