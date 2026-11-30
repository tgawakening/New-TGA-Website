/** Reduction state comes from the audit trail; no order column marks it. */
export type FeeChange = { action: string; detail: unknown };

/** Entries must be in ascending creation/id order. The first reduction after
 * the latest clear holds the fee to restore, even after several reductions. */
export function activeFeeReduction(entries: FeeChange[]): FeeChange | null {
  let first: FeeChange | null = null;
  for (const entry of entries) {
    if (entry.action === "AGREED_FEE_CLEARED") first = null;
    else if (entry.action === "AGREED_FEE_REDUCED" && !first) first = entry;
  }
  return first;
}
