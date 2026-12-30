import { sirahLeftHint, type SirahLeftBreakdown } from "./left-students";

/**
 * The headline cards on the Sīrah Overview, in funnel order. `monthName` is
 * the current billing month (the 7th-based cycle from currentSirahBillingMonth),
 * so the month cards read "December paid" / "December pending" until
 * 7 January and "January …" from then. They count TGA's own (direct)
 * students only; referral-partner students are in the Partners section.
 * "Active students" is those who can open the course now (canAccessSirah:
 * paid up, full scholarship or an open "pay later" grant), so students
 * locked out for an unpaid month are not in it. "<month> pending" is every
 * paying student who owes the month, including those whose access has lapsed
 * for non-payment, so it matches the "<Month> pending" pills in the Students
 * list and is not a share of Active students. Its hint splits it into those
 * with an open staff "pay later" grant (also their own card) and those to chase;
 * the card opens the Students list of those to chase.
 */
export type SirahOverviewTile = {
  label: string;
  value: number;
  hint: string;
  href: string | null;
};

export type SirahOverviewTileCounts = {
  total: number;
  /** Students who can open the course now (canAccessSirah). */
  withAccess: number;
  paidThisMonth: number;
  pendingThisMonth: number;
  /** Of pendingThisMonth, those with an open "pay later" grant. */
  pendingGraceThisMonth: number;
  scholarships: number;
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
    { label: "Active students", value: counts.withAccess, hint: "Enrolled with course access", href: null },
    { label: `${monthName} paid`, value: counts.paidThisMonth, hint: `Active paying students covered for ${monthName}`, href: null },
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: sirahPendingSplitHint(counts, monthName), href: canViewStudents ? "/admin/sirah?payment=MONTH_TO_CHASE" : null },
    { label: "Paying later (granted)", value: counts.pendingGraceThisMonth, hint: `Owe ${monthName}, with LMS access granted until a set date`, href: canViewStudents ? "/admin/sirah?payment=GRACE_ACCESS" : null },
    { label: "Scholarships", value: counts.scholarships, hint: "On full scholarship", href: null },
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

/** The one-line caption under the cards. */
export const sirahOverviewReconcileCaption = (monthName: string) =>
  `Active students are those with course access = ${monthName} paid + scholarships + students granted pay-later access. ${monthName} pending are enrolled but locked out until they pay or are granted access.`;
