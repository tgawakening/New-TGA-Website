/**
 * The four headline cards on the Sīrah Overview, in order. `monthName` is the
 * current billing month (the 7th-based cycle from currentSirahBillingMonth),
 * so the pending card reads "December pending" until 7 January and
 * "January pending" from then. The paid / revenue detail lives in Payments and
 * reviews, not here.
 */
export type SirahOverviewTile = {
  label: string;
  value: number;
  hint: string;
  href: string | null;
};

export function sirahOverviewTiles(
  counts: { total: number; pendingThisMonth: number; needsReview: number; scholarships: number },
  monthName: string,
  canViewStudents: boolean,
): SirahOverviewTile[] {
  return [
    { label: "Total registered", value: counts.total, hint: "All Sīrah registrations", href: canViewStudents ? "/admin/sirah" : null },
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: `Active paying students who still owe ${monthName}`, href: null },
    { label: "Needs attention", value: counts.needsReview, hint: "Receipts to review, checks or failures", href: canViewStudents ? "/admin/sirah/payments" : null },
    { label: "Scholarships", value: counts.scholarships, hint: "On full scholarship", href: null },
  ];
}
