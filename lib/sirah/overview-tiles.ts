import { sirahLeftHint, type SirahLeftBreakdown } from "./left-students";
import type { SirahPayerSplit } from "./month-owing";

/**
 * The Sīrah Overview cards, in three sections. `monthName` is the current
 * billing month (the 7th-based cycle from currentSirahBillingMonth), so the
 * cards read "December paid" until 7 January and "January paid" from then.
 * They count TGA's own (direct) students only; referral-partner students are
 * in the Partners section.
 *
 * - standing: every student in exactly one card, adding up to Total registered.
 * - coverage: the parts of Active (who can open the course now, by the
 *   classroom's own rule), adding up to it. Students whose month is due but
 *   whose access has not lapsed yet (the days up to the grace day) get their
 *   own card, shown only when there are any.
 * - action: the staff to-do list. The same students as above, so never part
 *   of a sum. Each card opens the Students list of exactly those students.
 *   "Reasons to set" shows only while a student who left has no recorded reason.
 */
export type SirahOverviewTile = {
  label: string;
  value: number;
  /** Four to six words: exactly what the card counts. */
  hint: string;
  /** A second line that splits the number, or "" for none. */
  detail: string;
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
  /** The Pending card: cannot open the course, and has not left. */
  owesNoAccess: number;
  owesNoAccessSplit: SirahPayerSplit;
  /** Students who have left (lib/sirah/left-students.ts), and why. */
  left: number;
  leftBreakdown: SirahLeftBreakdown;
  /** No access, not left, nothing owed: a record to look at. Normally 0. */
  toCheck: number;
  toChase: number;
  toChaseSplit: SirahPayerSplit;
  receiptsToApprove: number;
};

export type SirahOverviewTier = {
  title: string;
  tiles: SirahOverviewTile[];
  caption: string;
};

const n = (value: number) => value.toLocaleString("en-GB");
const sum = (values: number[], total: number) => `${values.map(n).join(" + ")} = ${n(total)}`;

/** "12 manual (you chase), 4 Stripe (retrying/failed)" */
export const sirahSplitText = (split: SirahPayerSplit) =>
  `${n(split.manual)} manual (you chase), ${n(split.stripe)} Stripe (retrying/failed)`;

/** The Pending card's shorter form: "19 manual + 2 Stripe" */
const pendingSplitText = (split: SirahPayerSplit) => `${n(split.manual)} manual + ${n(split.stripe)} Stripe`;

export function sirahOverviewTiers(
  counts: SirahOverviewTileCounts,
  monthName: string,
  canViewStudents: boolean,
): { standing: SirahOverviewTier; coverage: SirahOverviewTier; action: SirahOverviewTier } {
  const tile = (label: string, value: number, hint: string, query: string | null = null, detail = ""): SirahOverviewTile =>
    ({ label, value, hint, detail, href: canViewStudents && query !== null ? `/admin/sirah${query}` : null });
  const coverage = [
    tile(`${monthName} paid`, counts.accessPaid, `paid for ${monthName}`),
    tile("Scholarship", counts.accessScholarships, "free place"),
    tile("Pay-later", counts.accessPayLater, "access given, pays later", "?payment=GRACE_ACCESS"),
    ...(counts.accessDue ? [tile(`${monthName} due`, counts.accessDue, "fee due, access still open")] : []),
  ];
  const reasonsToSet = counts.leftBreakdown.NOT_MARKED;
  return {
    standing: {
      title: `Where our ${n(counts.total)} students stand`,
      tiles: [
        tile("Total registered", counts.total, "everyone who signed up", ""),
        tile("Active", counts.withAccess, "can open the course"),
        tile("Pending", counts.owesNoAccess, "owes, no access until paid", "?enrolment=OWES_NO_ACCESS", counts.owesNoAccess ? pendingSplitText(counts.owesNoAccessSplit) : ""),
        tile("Left", counts.left, "chose to stop", "?enrolment=LEFT", sirahLeftHint(counts.leftBreakdown)),
        ...(counts.toCheck ? [tile("To check", counts.toCheck, "no access, but nothing owed", "?enrolment=TO_CHECK")] : []),
      ],
      caption: `Active + Pending + Left${counts.toCheck ? " + To check" : ""} add up to the total: ${sum([counts.withAccess, counts.owesNoAccess, counts.left, ...(counts.toCheck ? [counts.toCheck] : [])], counts.total)}.`,
    },
    coverage: {
      title: "How the active students pay",
      tiles: coverage,
      caption: `These add up to Active: ${sum(coverage.map((item) => item.value), counts.withAccess)}.`,
    },
    action: {
      title: "Needs your action",
      tiles: [
        tile("To chase", counts.toChase, "owe a fee, follow up", "?payment=MONTH_TO_CHASE", counts.toChase ? sirahSplitText(counts.toChaseSplit) : ""),
        tile("Receipts to approve", counts.receiptsToApprove, "student uploaded proof; approve or reject", "?payment=RECEIPTS_TO_APPROVE"),
        ...(reasonsToSet ? [tile("Reasons to set", reasonsToSet, "left, no reason recorded yet", "?enrolment=REASON_TO_SET")] : []),
      ],
      caption: "The same students, already counted above. This is just your to-do list.",
    },
  };
}
