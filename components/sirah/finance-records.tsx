import { Fragment } from "react";
import type { Expense, ManualRefund, PartnerRemittance } from "@prisma/client";
import { formatSirahMoney, minorToDecimal } from "@/lib/sirah/catalog";
import { EXPENSE_ACCOUNT_LABELS, EXPENSE_ACCOUNTS, EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, expenseCategory, FINANCE_ACCOUNT_LABELS, formatGbp, STRIPE_FEES_LABEL, type ExpenseCategory, type FinanceAccountNet, type FinanceGlance } from "@/lib/sirah/finance";
import { SIRAH_PARTNERS } from "@/lib/sirah/partners";
import {
  addExpense,
  addManualRefund,
  addPartnerRemittance,
  editExpense,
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

/** The month's Net per account (financeAccountNets), with the overall Net as the total row. */
export function AccountNets({ rows, glance }: { rows: FinanceAccountNet[]; glance: FinanceGlance }) {
  const less = (pence: number) => (pence ? `−${formatGbp(pence)}` : formatGbp(0));
  const cells = (row: Pick<FinanceAccountNet, "collectedGbp" | "refundsGbp" | "expensesGbp" | "netGbp">) => <>
    <td data-label="Collected">{formatGbp(row.collectedGbp)}</td>
    <td data-label="− Refunds">{less(row.refundsGbp)}</td>
    <td data-label="− Fees and expenses">{less(row.expensesGbp)}</td>
    <td data-label="= Net"><strong className={row.netGbp < 0 ? f.negative : undefined}>{formatGbp(row.netGbp)}</strong></td>
  </>;
  return <div className={f.glanceHeadline}>
    <h4>Net for {glance.monthName} by account</h4>
    <div className={styles.tableWrap}><table className={`${styles.table} ${f.accounts}`}>
      <thead><tr><th scope="col">Account</th><th scope="col">Collected</th><th scope="col">− Refunds</th><th scope="col">− Fees and expenses<small>Operating expenses and salaries</small></th><th scope="col">= Net</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.account}><th scope="row">{row.label}</th>{cells(row)}</tr>)}</tbody>
      <tfoot><tr><th scope="row">All accounts</th>{cells(glance)}</tr></tfoot>
    </table></div>
  </div>;
}

const categoryHelp: Record<ExpenseCategory, string> = {
  OPERATING: "Software, payment fees and other running costs.",
  SALARIES: "Anyone TGA pays.",
};

/** The fields of one entry, shared by the record and edit forms. Empty when recording: a category must be chosen. */
function ExpenseFields({ row, period }: { row?: Expense; period: string }) {
  return <>
    <input type="hidden" name="period" value={period} />
    <label className={styles.field}>Category<select name="category" defaultValue={row ? expenseCategory(row.category) : ""} required>
      {row ? null : <option value="" disabled>Choose…</option>}
      {EXPENSE_CATEGORIES.map(category => <option key={category} value={category}>{EXPENSE_CATEGORY_LABELS[category]}</option>)}
    </select></label>
    <label className={styles.field}>Deducted from<select name="account" defaultValue={row?.account ?? ""} required>
      {row ? null : <option value="" disabled>Choose…</option>}
      {EXPENSE_ACCOUNTS.map(account => <option key={account} value={account}>{EXPENSE_ACCOUNT_LABELS[account]}</option>)}
    </select></label>
    <label className={styles.field}>Paid to<input name="label" maxLength={191} defaultValue={row?.label} placeholder="Name of person or service" required /></label>
    <label className={styles.field}>Month<input type="month" name="periodMonth" defaultValue={row?.periodMonth ?? period} required /></label>
    <label className={styles.field}>Currency<input name="currency" defaultValue={row?.currency ?? "GBP"} maxLength={3} pattern="[A-Za-z]{3}" required /></label>
    <label className={styles.field}>Amount<input name="amount" inputMode="decimal" defaultValue={row ? minorToDecimal(row.amountMinor, row.currency) : undefined} required /></label>
    <label className={`${styles.field} ${f.wide}`}>Note <small>Optional</small><input name="note" maxLength={500} defaultValue={row?.note ?? undefined} /></label>
  </>;
}

export function Expenses({ rows, totals, period, canEdit }: { rows: Expense[]; totals: Record<ExpenseCategory, number>; period: string; canEdit: boolean }) {
  return <section id="finance-expenses" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-expenses-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{monthLabel(period)} · costs</p><h3 id="finance-expenses-heading">Expenses</h3><p>What TGA paid out for the month, as operating expenses or salaries. Both come off Net for the month.</p></div></div>
    {EXPENSE_CATEGORIES.map(category => {
      const items = rows.filter(row => expenseCategory(row.category) === category);
      return <div key={category}>
        <h4 className={f.subhead}>{EXPENSE_CATEGORY_LABELS[category]} · {formatGbp(totals[category])}</h4>
        <p className={styles.muted}>{categoryHelp[category]}</p>
        {items.length ? <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th scope="col">Paid to</th><th scope="col">Deducted from</th><th scope="col">Amount</th><th scope="col">Note</th><th scope="col">Recorded by</th>{canEdit ? <th scope="col"><span className={f.srOnly}>Actions</span></th> : null}</tr></thead>
          <tbody>{items.map(row => <Fragment key={row.id}>
            <tr className={canEdit ? f.editable : undefined}>
              <td>{row.label}</td><td>{EXPENSE_ACCOUNT_LABELS[row.account]}</td><td>{money(row.amountMinor, row.currency)}</td><td>{row.note ?? ""}</td><td>{row.createdBy}</td>
              {canEdit ? <td><div className={f.rowActions}><form action={removeExpense}><input type="hidden" name="id" value={row.id} /><input type="hidden" name="period" value={period} /><button type="submit" className={f.remove}>Remove</button></form></div></td> : null}
            </tr>
            {canEdit ? <tr><td colSpan={6} className={f.editCell}><details className={f.formDetails}>
              <summary aria-label={`Edit ${row.label}`}>Edit</summary>
              <form action={editExpense} className={f.form}>
                <input type="hidden" name="id" value={row.id} />
                <ExpenseFields row={row} period={period} />
                <button type="submit" className={styles.periodButton}>Save changes</button>
              </form>
            </details></td></tr> : null}
          </Fragment>)}</tbody>
        </table></div> : <p className={styles.muted}>None recorded for {monthLabel(period)}.</p>}
      </div>;
    })}
    {canEdit ? <details className={f.formDetails}>
      <summary>Add an expense or salary</summary>
      <form action={addExpense} className={f.form}>
        <ExpenseFields period={period} />
        <button type="submit" className={styles.periodButton}>Add entry</button>
      </form>
    </details> : null}
    {canEdit ? <details className={f.formDetails}>
      <summary>Log Stripe fees</summary>
      <form action={addExpense} className={f.form}>
        <input type="hidden" name="period" value={period} />
        <input type="hidden" name="category" value="OPERATING" /><input type="hidden" name="account" value="STRIPE" />
        <input type="hidden" name="label" value={STRIPE_FEES_LABEL} /><input type="hidden" name="currency" value="GBP" />
        <label className={styles.field}>Month<input type="month" name="periodMonth" defaultValue={period} required /></label>
        <label className={styles.field}>Fees in GBP<input name="amount" inputMode="decimal" required /><small>The processing fees Stripe kept that month</small></label>
        <label className={`${styles.field} ${f.wide}`}>Note <small>Optional</small><input name="note" maxLength={500} /></label>
        <button type="submit" className={styles.periodButton}>Log fees</button>
      </form>
    </details> : null}
  </section>;
}
