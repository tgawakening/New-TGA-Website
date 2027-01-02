import type { ReactNode } from "react";
import { FINANCE_ADVANCE_NOTE, formatGbp, type FinanceGlance } from "@/lib/sirah/finance";

type ClassName = "headline" | "pair" | "small" | "big" | "mid" | "note" | "lines" | "net" | "negative" | "advanceNote" | "collected" | "parts";

/**
 * One month at a glance: Net, Pending and Coming later. The admin Finance page
 * and the teacher Earnings page both render this from financeMonthView, so the
 * labels and figures are the same on each. `classes` styles it for the page.
 * `splitExpenses` (admin only) shows operating expenses and salaries on their
 * own lines; the teacher page shows their total, never what TGA pays in salaries.
 * `collectedSplit` (admin only) shows the Collected total by account under it,
 * and `children` (admin only) go under the Net card: the Net by account.
 */
export function FinanceGlancePanel({ glance, classes: s, netNote, splitExpenses = false, collectedSplit, children }: { glance: FinanceGlance; classes: Partial<Record<ClassName, string>>; netNote: string; splitExpenses?: boolean; collectedSplit?: { label: string; gbpPence: number }[]; children?: ReactNode }) {
  const { monthName, netGbp, collectedGbp, refundsGbp, expensesGbp, operatingGbp, salariesGbp, pending, comingLater } = glance;
  const less = (pence: number) => (pence ? `−${formatGbp(pence)}` : formatGbp(0));
  return <>
    <div className={s.headline}>
      <h4>Net for {monthName}</h4>
      <p className={s.big}>{formatGbp(netGbp)}</p>
      <p className={s.note}>{netNote}</p>
      <dl className={s.lines}>
        <div className={s.collected}>
          <dt>Collected for {monthName}</dt><dd>{formatGbp(collectedGbp)}</dd>
          {collectedSplit ? <dd className={s.parts}>= {collectedSplit.map(part => `${part.label} ${formatGbp(part.gbpPence)}`).join(" + ")}</dd> : null}
        </div>
        <div><dt>− Refunds ({monthName})</dt><dd className={refundsGbp ? s.negative : ""}>{less(refundsGbp)}</dd></div>
        {(splitExpenses ? [["Operating expenses", operatingGbp], ["Salaries", salariesGbp]] as const : [["Expenses", expensesGbp]] as const).map(([label, pence]) =>
          <div key={label}><dt>− {label} ({monthName})</dt><dd className={pence ? s.negative : ""}>{less(pence)}</dd></div>)}
        <div className={s.net}><dt>= Net for {monthName}</dt><dd>{formatGbp(netGbp)}</dd></div>
      </dl>
    </div>
    {children}
    <div className={s.pair}>
      <div className={s.small}>
        <h4>Pending</h4>
        <p className={s.mid}>{formatGbp(pending.gbpPence)}</p>
        <p className={s.note}>Owe for this month, not paid yet ({pending.students} {pending.students === 1 ? "student" : "students"}).</p>
      </div>
      <div className={s.small}>
        <h4>Coming later</h4>
        <p className={s.mid}>{formatGbp(comingLater.gbpPence)}</p>
        <dl className={s.lines}>
          <div><dt>Pay-later students ({comingLater.students})</dt><dd>{formatGbp(comingLater.studentsGbpPence)}</dd></div>
          {comingLater.partners.length ? <div><dt>{comingLater.partners.join(" and ")} share</dt><dd>{formatGbp(comingLater.partnerGbpPence)}</dd></div> : null}
          <div className={s.net}><dt>= Coming later</dt><dd>{formatGbp(comingLater.gbpPence)}</dd></div>
        </dl>
        <p className={s.note}>Not counted as pending.</p>
      </div>
    </div>
    <p className={s.advanceNote}>{FINANCE_ADVANCE_NOTE}</p>
  </>;
}
