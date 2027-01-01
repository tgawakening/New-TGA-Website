import type { Expense, ManualRefund, PartnerRemittance } from "@prisma/client";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, expenseCategory, FINANCE_ACCOUNT_LABELS, formatGbp, type ExpenseCategory, type FinanceTeacherSplitView } from "@/lib/sirah/finance";
import { SIRAH_PARTNERS } from "@/lib/sirah/partners";
import {
  addExpense,
  addManualRefund,
  addPartnerRemittance,
  changeExpenseCategory,
  payPartnerRemittance,
  removeExpense,
  removeManualRefund,
  removePartnerRemittance,
  sendManualRefund,
  updateFxRates,
} from "@/app/admin/sirah/(workspace)/finance/actions";
import styles from "./course-revenue.module.css";
import f from "./finance.module.css";

/* Finance records the payment system does not hold (Phase 2): manual
 * refunds, referral partner remittances and the FX rates. Lists for everyone
 * who can open the Finance page; the forms only for the Super Admin and
 * Admins (`canEdit`). Every action re-checks the role on the server. */

const money = (minor: number, currency: string) => {
  try { return formatSirahMoney(minor, currency); } catch { return `${currency} ${minor}`; }
};
const day = (value: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(value);
const monthLabel = (key: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));

export function ManualRefunds({ rows, period, today, canEdit }: { rows: ManualRefund[]; period: string; today: string; canEdit: boolean }) {
  return <section id="finance-refunds" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-refunds-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{monthLabel(period)} · refunds done by hand</p><h3 id="finance-refunds-heading">Manual refunds</h3><p>Refunds the payment system does not record. Sent ones come off this month; pending ones are listed only.</p></div></div>
    {rows.length ? <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th scope="col">Student</th><th scope="col">Account</th><th scope="col">Amount</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Note</th>{canEdit ? <th scope="col"><span className={f.srOnly}>Actions</span></th> : null}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td>{row.studentName}</td>
        <td>{FINANCE_ACCOUNT_LABELS[row.account]}</td>
        <td>{money(row.amountMinor, row.currency)}</td>
        <td>{day(row.occurredOn)}</td>
        <td>{row.status === "SENT" ? "Sent" : "Pending"}</td>
        <td>{row.note ?? ""}</td>
        {canEdit ? <td><div className={f.rowActions}>
          {row.status === "PENDING" ? <form action={sendManualRefund} className={f.inline}>
            <input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} />
            <label className={styles.field}>Sent on<input type="date" name="sentOn" max={today} defaultValue={today} required /></label>
            <button type="submit" className={styles.periodButton}>Mark sent</button>
          </form> : null}
          <form action={removeManualRefund}><input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} /><button type="submit" className={f.remove}>Remove</button></form>
        </div></td> : null}
      </tr>)}</tbody>
    </table></div> : <p className={styles.muted}>No manual refunds dated in {monthLabel(period)}.</p>}
    {canEdit ? <details className={f.formDetails}>
      <summary>Record a manual refund</summary>
      <form action={addManualRefund} className={f.form}>
        <input type="hidden" name="period" value={period} />
        <label className={styles.field}>Student name<input name="studentName" maxLength={191} required /></label>
        <label className={styles.field}>Account<select name="account" defaultValue="AREEJ"><option value="AREEJ">{FINANCE_ACCOUNT_LABELS.AREEJ}</option><option value="STRIPE">{FINANCE_ACCOUNT_LABELS.STRIPE}</option></select></label>
        <label className={styles.field}>Currency<input name="currency" defaultValue="PKR" maxLength={3} pattern="[A-Za-z]{3}" required /></label>
        <label className={styles.field}>Amount<input name="amount" inputMode="decimal" placeholder="8619" required /></label>
        <label className={styles.field}>Date<input type="date" name="occurredOn" max={today} defaultValue={today} required /><small>The day it was sent, or is due</small></label>
        <label className={styles.field}>Status<select name="status" defaultValue="SENT"><option value="SENT">Sent</option><option value="PENDING">Pending</option></select></label>
        <label className={styles.field}>Order id <small>Optional</small><input name="orderId" maxLength={191} /></label>
        <label className={`${styles.field} ${f.wide}`}>Note <small>Optional</small><input name="note" maxLength={500} /></label>
        <button type="submit" className={styles.periodButton}>Record refund</button>
      </form>
    </details> : null}
  </section>;
}

export function PartnerRemittances({ rows, upcoming, period, canEdit }: { rows: PartnerRemittance[]; upcoming: PartnerRemittance[]; period: string; canEdit: boolean }) {
  const list = (items: PartnerRemittance[]) => <div className={styles.tableWrap}><table className={styles.table}>
    <thead><tr><th scope="col">Partner</th><th scope="col">For month</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Note</th>{canEdit ? <th scope="col"><span className={f.srOnly}>Actions</span></th> : null}</tr></thead>
    <tbody>{items.map(row => <tr key={row.id}>
      <td>{row.partnerName}</td><td>{monthLabel(row.periodMonth)}</td><td>{money(row.amountMinor, row.currency)}</td><td>{row.status === "PAID" ? "Paid" : "Upcoming"}</td><td>{row.note ?? ""}</td>
      {canEdit ? <td><div className={f.rowActions}>
        {row.status === "UPCOMING" ? <form action={payPartnerRemittance}><input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} /><button type="submit" className={styles.periodButton}>Mark paid</button></form> : null}
        <form action={removePartnerRemittance}><input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} /><button type="submit" className={f.remove}>Remove</button></form>
      </div></td> : null}
    </tr>)}</tbody>
  </table></div>;
  return <section id="finance-partner" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-partner-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{monthLabel(period)} · referral partners</p><h3 id="finance-partner-heading">Partner remittances</h3><p>Lump sums a partner collects from its own students and pays to TGA. Paid ones count in the month they are for.</p></div></div>
    {rows.length ? list(rows) : <p className={styles.muted}>No remittance recorded for {monthLabel(period)}.</p>}
    {upcoming.length ? <><h4 className={f.subhead}>Upcoming, other months</h4>{list(upcoming)}</> : null}
    {canEdit ? <details className={f.formDetails}>
      <summary>Record a remittance</summary>
      <form action={addPartnerRemittance} className={f.form}>
        <input type="hidden" name="period" value={period} />
        <label className={styles.field}>Partner<input name="partnerName" list="finance-partners" defaultValue={SIRAH_PARTNERS[0]?.name ?? ""} maxLength={191} required /></label>
        <datalist id="finance-partners">{SIRAH_PARTNERS.map(partner => <option key={partner.code} value={partner.name} />)}</datalist>
        <label className={styles.field}>For month<input type="month" name="periodMonth" defaultValue={period} required /></label>
        <label className={styles.field}>Currency<input name="currency" defaultValue="PKR" maxLength={3} pattern="[A-Za-z]{3}" required /></label>
        <label className={styles.field}>Amount<input name="amount" inputMode="decimal" required /></label>
        <label className={styles.field}>Status<select name="status" defaultValue="PAID"><option value="PAID">Paid</option><option value="UPCOMING">Upcoming</option></select></label>
        <label className={`${styles.field} ${f.wide}`}>Note <small>Optional</small><input name="note" maxLength={500} /></label>
        <button type="submit" className={styles.periodButton}>Record remittance</button>
      </form>
    </details> : null}
  </section>;
}

export function FxRates({ rates, period, canEdit }: { rates: [string, number][]; period: string; canEdit: boolean }) {
  return <section id="finance-rates" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-rates-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Conversion</p><h3 id="finance-rates-heading">FX rates</h3><p>Units of each currency per £1, used for every GBP figure on this page. Approximate: Stripe&apos;s own rate on each charge decides what settles.</p></div></div>
    {canEdit ? <form action={updateFxRates} className={f.form}>
      <input type="hidden" name="period" value={period} />
      {rates.map(([currency, rate]) => <label key={currency} className={styles.field}>{currency} per £1<input name={`rate:${currency}`} inputMode="decimal" defaultValue={String(rate)} required /></label>)}
      <label className={styles.field}>Add currency <small>Optional</small><input name="newCurrency" maxLength={3} pattern="[A-Za-z]{3}" placeholder="AED" /></label>
      <label className={styles.field}>Its rate per £1<input name="newRate" inputMode="decimal" /></label>
      <button type="submit" className={styles.periodButton}>Save rates</button>
    </form> : <p className={styles.muted}>{rates.map(([currency, rate]) => `${currency} ${rate}`).join(" · ")}</p>}
  </section>;
}

const CategoryOptions = () => EXPENSE_CATEGORIES.map(category => <option key={category} value={category}>{EXPENSE_CATEGORY_LABELS[category]}</option>);

export function Expenses({ rows, totals, period, canEdit }: { rows: Expense[]; totals: Record<ExpenseCategory, number>; period: string; canEdit: boolean }) {
  return <section id="finance-expenses" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-expenses-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{monthLabel(period)} · costs</p><h3 id="finance-expenses-heading">Expenses and teacher pay</h3><p>Operating costs (software, payment fees, other running costs) come off before the teacher. Teacher pay is its own line in the statement.</p></div></div>
    {EXPENSE_CATEGORIES.map(category => {
      const items = rows.filter(row => expenseCategory(row.category) === category);
      return <div key={category}>
        <h4 className={f.subhead}>{EXPENSE_CATEGORY_LABELS[category]} · {formatGbp(totals[category])}</h4>
        {items.length ? <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th scope="col">For</th><th scope="col">Amount</th><th scope="col">Note</th><th scope="col">Recorded by</th>{canEdit ? <th scope="col"><span className={f.srOnly}>Actions</span></th> : null}</tr></thead>
          <tbody>{items.map(row => <tr key={row.id}>
            <td>{row.label}</td><td>{money(row.amountMinor, row.currency)}</td><td>{row.note ?? ""}</td><td>{row.createdBy}</td>
            {canEdit ? <td><div className={f.rowActions}>
              <form action={changeExpenseCategory} className={f.inline}>
                <input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} />
                <label className={styles.field}>Category<select name="category" defaultValue={category}><CategoryOptions /></select></label>
                <button type="submit" className={styles.periodButton}>Save</button>
              </form>
              <form action={removeExpense}><input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} /><button type="submit" className={f.remove}>Remove</button></form>
            </div></td> : null}
          </tr>)}</tbody>
        </table></div> : <p className={styles.muted}>{category === "TEACHER_PAY" ? "No teacher pay" : "No operating expenses"} recorded for {monthLabel(period)}.</p>}
      </div>;
    })}
    {canEdit ? <details className={f.formDetails}>
      <summary>Record an expense or teacher pay</summary>
      <form action={addExpense} className={f.form}>
        <input type="hidden" name="period" value={period} />
        <label className={styles.field}>Category<select name="category" defaultValue="" required><option value="" disabled>Choose…</option><CategoryOptions /></select></label>
        <label className={styles.field}>For<input name="label" maxLength={191} placeholder="Claude" required /></label>
        <label className={styles.field}>Month<input type="month" name="periodMonth" defaultValue={period} required /></label>
        <label className={styles.field}>Currency<input name="currency" defaultValue="GBP" maxLength={3} pattern="[A-Za-z]{3}" required /></label>
        <label className={styles.field}>Amount<input name="amount" inputMode="decimal" required /></label>
        <label className={`${styles.field} ${f.wide}`}>Note <small>Optional</small><input name="note" maxLength={500} /></label>
        <button type="submit" className={styles.periodButton}>Record</button>
      </form>
    </details> : null}
  </section>;
}

/** The teacher split for planning (admin page only): one card per revenue-partner teacher. */
export function TeacherSplits({ splits, period }: { splits: FinanceTeacherSplitView[]; period: string }) {
  return <section id="finance-split" className={`ga-admin-workspace-card ${styles.totalsSection}`} aria-labelledby="finance-split-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{monthLabel(period)} · planning</p><h3 id="finance-split-heading">Teacher split</h3><p>Recognised revenue in GBP (partner remittances included), less this month&apos;s refunds and operating expenses (teacher pay is not taken off), shared at each teacher&apos;s agreed percent. Advances are settled manually and are not deducted here. The teacher&apos;s Earnings page shows the At a glance figures above, not this split.</p></div><span className={styles.sectionBadge}>GBP, approximate</span></div>
    {splits.length ? <div className={f.split}>{splits.map(split => <div className={f.splitCard} key={split.email}>
      <h4>{split.email}</h4>
      <p>Agreed share {split.percent}%</p>
      <dl className={f.kv}>
        <dt>Recognised revenue</dt><dd>{formatGbp(split.recognisedGbp)}</dd>
        <dt className={f.indent}>of which partner remittances</dt><dd className={f.indent}>{formatGbp(split.partnerGbp)}</dd>
        <dt>Refunds</dt><dd>{split.refundsGbp ? `−${formatGbp(split.refundsGbp)}` : formatGbp(0)}</dd>
        <dt>Operating expenses</dt><dd>{split.expensesGbp ? `−${formatGbp(split.expensesGbp)}` : formatGbp(0)}</dd>
        <dt>Base for the split</dt><dd className={split.netGbp < 0 ? f.negative : ""}>{formatGbp(split.netGbp)}</dd>
        <dt>Teacher share ({split.percent}%)</dt><dd className={f.strong}>{formatGbp(split.shareGbp)}</dd>
        <dt>Other share ({split.otherPercent}%)</dt><dd>{formatGbp(split.otherShareGbp)}</dd>
      </dl>
    </div>)}</div> : <p className={styles.muted}>No teacher is marked as a revenue partner. Mark one on Live sessions to see the split.</p>}
  </section>;
}
