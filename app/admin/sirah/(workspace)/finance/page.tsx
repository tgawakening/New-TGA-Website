import { Fragment } from "react";
import { requireFinanceAccess } from "@/lib/sirah/finance-access";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { Expenses, FxRates, ManualRefunds, PartnerRemittances, TeacherSplits } from "@/components/sirah/finance-records";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { previousMonth } from "@/lib/sirah/course-revenue-period";
import { ordinal } from "@/lib/sirah/billing-cycle";
import { FINANCE_ACCOUNT_LABELS, FINANCE_ACCOUNTS, formatGbp, toGbpPence } from "@/lib/sirah/finance";
import { sirahMethodLabel } from "@/lib/sirah/payment-totals";
import { financeExpenses, financeMonthCollected, financeMonthOwed, financePartnerShareDue, financeMonthReport, financePendingExpected, financeRevenuePartners, financeTeacherSplit } from "@/services/finance.service";
import { MoneyRows } from "@/components/sirah/course-revenue-money";
import styles from "@/components/sirah/course-revenue.module.css";
import f from "@/components/sirah/finance.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const money = (minor: number, currency: string) => {
  try { return formatSirahMoney(minor, currency); } catch { return `${currency} ${minor}`; }
};

type Money = { currency: string; amountMinor: number }[];

/** One by-account cell: original currencies, with the GBP equivalent under any non-GBP amount. */
function AccountCell({ label, values, gbpPence, negative }: { label: string; values: Money; gbpPence: number; negative?: boolean }) {
  const nonGbp = values.some(value => value.amountMinor && value.currency !== "GBP");
  return <td data-label={label}>
    <MoneyRows values={values.length ? values : [{ currency: "GBP", amountMinor: 0 }]} />
    {nonGbp ? <span className={f.gbp}>≈ {negative && gbpPence ? "−" : ""}{formatGbp(gbpPence)}</span> : null}
  </td>;
}

/** Finance / Monthly revenue: the course's money for one month, by account,
 * live from the database (the finance methodology: lib/sirah/finance.ts).
 * Super Admin, Admin and Manager. Read-only. */
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ period?: string | string[]; notice?: string | string[]; error?: string | string[] }> }) {
  const { role, roleLabel } = await requireFinanceAccess();
  // Records are kept by the Super Admin and Admins; Managers view only (actions re-check).
  const canEdit = role === "SUPER_ADMIN";
  const params = await searchParams;
  const notice = typeof params.notice === "string" ? params.notice.slice(0, 200) : null;
  const error = typeof params.error === "string" ? params.error.slice(0, 200) : null;
  const now = new Date();
  const [report, standing, partners] = await Promise.all([
    financeMonthReport(typeof params.period === "string" ? params.period : undefined, now),
    financePendingExpected(now),
    financeRevenuePartners(),
  ]);
  const { period, gbp } = report;
  // The split for planning reads the same recognised revenue as this page (financeTeacherSplit).
  const [expenses, splits, owed, partnerDue, collected] = await Promise.all([
    financeExpenses(period.key),
    Promise.all(partners.map(async host => ({ email: host.email, ...(await financeTeacherSplit(period.key, host, now)) }))),
    financeMonthOwed(period, now),
    financePartnerShareDue(period, report.records.remittances, report.rates, now),
    financeMonthCollected(period, report.rates, now),
  ]);
  // At a glance: collected for the month (the Overview revenue cards' basis), then refunds and expenses as their own lines.
  const expenseUnconverted = new Set<string>();
  const expensesGbp = expenses.reduce((sum, item) => {
    const pence = toGbpPence(item.amountMinor, item.currency, report.rates);
    if (pence === null) expenseUnconverted.add(item.currency);
    return sum + (pence ?? 0);
  }, 0);
  const monthName = period.label.split(" ")[0];
  const netGbp = collected.gbpPence - gbp.refunds - expensesGbp;
  // By account: Collected (the same fee-month basis) and the month's refunds, for every account with either.
  const accountRows = FINANCE_ACCOUNTS.map(account => {
    const refunds = report.accounts.find(item => item.account === account);
    return {
      account,
      label: FINANCE_ACCOUNT_LABELS[account],
      collected: collected.accounts[account] ?? { currencies: [], gbpPence: 0 },
      refunds: { currencies: (refunds?.currencies ?? []).filter(line => line.refundMinor).map(line => ({ currency: line.currency, amountMinor: line.refundMinor })), gbpPence: refunds?.gbp.refunds ?? 0 },
    };
  }).filter(row => row.collected.currencies.length || row.refunds.currencies.length);
  const months: { key: string; label: string }[] = [];
  for (let key = period.current, i = 0; i < 12; i++, key = previousMonth(key))
    months.push({ key, label: new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`)) });
  const rates = Object.entries(report.rates).filter(([currency]) => currency !== "GBP").sort(([a], [b]) => a.localeCompare(b));
  const unconverted = [...new Set([...report.unconverted, ...standing.unconverted, ...splits.flatMap(split => split.unconverted), ...owed.unconverted, ...partnerDue.unconverted, ...collected.unconverted, ...expenseUnconverted])];
  const dated = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Karachi" });
  const windowDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi" });
  const windowLabel = `${windowDay.format(period.start)} to ${windowDay.format(new Date(period.end.getTime() - 1))}`;

  return <div className={styles.report}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>{roleLabel}{canEdit ? "" : " · read-only"}</p><h2>Finance · Monthly revenue</h2><p>What the course received and earned each month, by account, with one GBP total.</p></div>
    </header>

    <section className={`ga-admin-workspace-card ${f.glance}`} aria-labelledby="finance-glance-heading">
      <p className={styles.eyebrow}>At a glance</p>
      <h3 id="finance-glance-heading">{period.label}</h3>
      <div className={f.glanceHeadline}>
        <h4>Collected for {monthName}</h4>
        <p className={f.glanceBig}>{formatGbp(collected.gbpPence)}</p>
        <p className={f.glanceNote}>Fees from TGA&apos;s own students paid for the {monthName} billing month ({collected.students} {collected.students === 1 ? "student" : "students"}), by the month the fee is for. {collected.cardRefundsGbpPence > 0 ? `The ${monthName} revenue cards on Overview show this less ${formatGbp(collected.cardRefundsGbpPence)} already refunded; here refunds are their own line.` : `The same total as the ${monthName} revenue cards on Overview.`}</p>
        <dl className={f.glanceLines}>
          <div><dt>Collected for {monthName}</dt><dd>{formatGbp(collected.gbpPence)}</dd></div>
          <div><dt>− Refunds ({monthName})</dt><dd className={gbp.refunds ? f.negative : ""}>{gbp.refunds ? `−${formatGbp(gbp.refunds)}` : formatGbp(0)}</dd></div>
          <div><dt>− Expenses ({monthName})</dt><dd className={expensesGbp ? f.negative : ""}>{expensesGbp ? `−${formatGbp(expensesGbp)}` : formatGbp(0)}</dd></div>
          <div className={f.glanceNet}><dt>= Net for {monthName}</dt><dd>{formatGbp(netGbp)}</dd></div>
        </dl>
      </div>
      <div className={f.glancePair}>
        <div className={f.glanceSmall}>
          <h4>Pending</h4>
          <p className={f.glanceMid}>{formatGbp(owed.pending.gbpPence)}</p>
          <p className={f.glanceNote}>Owe for this month, not paid yet ({owed.pending.students} {owed.pending.students === 1 ? "student" : "students"}).</p>
        </div>
        <div className={f.glanceSmall}>
          <h4>Coming later</h4>
          <p className={f.glanceMid}>{formatGbp(owed.comingLater.gbpPence + partnerDue.dueGbpPence)}</p>
          <p className={f.glanceNote}>Students promised a date ({owed.comingLater.students}){partnerDue.dueGbpPence > 0 && partnerDue.partners.length ? `, plus ${partnerDue.partners.join(" and ")}'s share for this month` : ""}, due to us later. Not counted as pending.</p>
        </div>
      </div>
    </section>

    {notice ? <p className={f.flash} role="status">{notice}</p> : null}
    {error ? <p className={f.flashError} role="alert">{error}</p> : null}

    <section className={`ga-admin-workspace-card ${styles.periodBar}`} aria-label="Report month">
      <div><p className={styles.eyebrow}>Month · Asia/Karachi</p><h3>{period.label}</h3><p>Billing month: {windowLabel}. Cash and refunds use the date money moved. Pending and Expected show the position now.</p></div>
      <div className={styles.periodForms}>
        <form method="get" className={styles.periodForm}><label className={styles.field}>Month<select name="period" defaultValue={period.key}>
          {months.map(month => <option key={month.key} value={month.key}>{month.label}{month.key === period.current ? " (this month)" : ""}</option>)}
          {!months.some(month => month.key === period.key) && <option value={period.key}>{period.label}</option>}
        </select></label><button type="submit" className={styles.periodButton}>View</button></form>
        <form method="get" className={styles.periodForm}><label className={styles.field}>Another month<input type="month" name="period" max={period.current} defaultValue={period.key} required /></label><button type="submit" className={styles.periodButton}>View month</button></form>
      </div>
    </section>

    <section className={`ga-admin-workspace-card ${styles.totalsSection}`} aria-labelledby="finance-gbp-heading">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{period.label} · all accounts</p><h3 id="finance-gbp-heading">GBP grand total</h3><p>Every currency converted with the rates below.</p></div><span className={styles.sectionBadge}>GBP, approximate</span></div>
      <div className={styles.summary}>
        <div className={styles.card}><h4>Collected for {monthName}</h4><p>Fees paid for the billing month</p><p className={f.big}>{formatGbp(collected.gbpPence)}</p><p className={f.cardNote}>TGA&apos;s own students, as on the Overview {monthName} revenue cards (before refunds).</p></div>
        <div className={styles.card}><h4>Refunds</h4><p>Deducted this month</p><p className={`${f.big} ${gbp.refunds ? f.negative : ""}`}>{gbp.refunds ? `−${formatGbp(gbp.refunds)}` : formatGbp(0)}</p></div>
        <div className={`${styles.card} ${styles.netCard}`}><h4>Net for {monthName}</h4><p>Collected less refunds and expenses</p><p className={f.big}>{formatGbp(netGbp)}</p>{expensesGbp ? <p className={f.cardNote}>After {formatGbp(expensesGbp)} of expenses.</p> : null}</div>
      </div>
      <p className={styles.tableFootnote}>Annual fees paid ahead, earned over the year: {formatGbp(gbp.advanceHeld)}</p>
    </section>

    <section className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-accounts-heading">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{period.label} · by account</p><h3 id="finance-accounts-heading">Where the money landed</h3><p>Original currencies, with the GBP equivalent under any non-GBP amount.</p></div></div>
      <div className={styles.tableWrap}><table className={`${styles.table} ${f.accounts}`}>
        <thead><tr><th scope="col">Account</th><th scope="col">Collected<small>Fees paid for {monthName}</small></th><th scope="col">Refunds<small>Deducted in the month they happened</small></th></tr></thead>
        <tbody>{accountRows.map(row => <tr key={row.account}>
          <th scope="row">{row.label}</th>
          <AccountCell label="Collected" values={row.collected.currencies} gbpPence={row.collected.gbpPence} />
          <AccountCell label="Refunds" values={row.refunds.currencies} gbpPence={row.refunds.gbpPence} negative />
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Total in GBP</th>
          <td data-label="Collected"><span className={f.gbpTotal}>{formatGbp(collected.gbpPence)}</span></td>
          <td data-label="Refunds"><span className={f.gbpTotal}>{gbp.refunds ? `−${formatGbp(gbp.refunds)}` : formatGbp(0)}</span></td>
        </tr></tfoot>
      </table></div>
      <p className={styles.tableFootnote}>Collected is TGA&apos;s own students, by the account their payment method lands in. Refunds include manual refunds marked sent.</p>
    </section>

    <ManualRefunds rows={report.records.manualRefunds} period={period.key} today={pakistanCalendarDate(now)} canEdit={canEdit} />
    <PartnerRemittances rows={report.records.remittances} upcoming={report.records.upcomingRemittances} period={period.key} canEdit={canEdit} />
    <Expenses rows={expenses} period={period.key} canEdit={canEdit} />
    <TeacherSplits splits={splits} period={period.key} />

    <section className={`ga-admin-workspace-card ${styles.totalsSection}`} aria-labelledby="finance-pending-heading">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Now · {dated.format(now)}</p><h3 id="finance-pending-heading">Pending vs Expected</h3><p>From each student&apos;s fee status, as on the register sheet. Current batch, TGA&apos;s own students.</p></div></div>
      <div className={f.split}>
        {([["Pending", "Current cycle unpaid, no reply from the student (includes card declined).", standing.pending], ["Expected", "Access granted until a date the student committed to.", standing.expected]] as const).map(([title, note, value]) => (
          <div className={f.splitCard} key={title}>
            <h4>{title} · {value.students} {value.students === 1 ? "student" : "students"}</h4>
            <p>{note}</p>
            <dl className={f.kv}>
              <dt>Stripe (card), in GBP</dt><dd className={f.strong}>{formatGbp(value.stripeGbpPence)}</dd>
              {value.manual.length ? value.manual.map(item => <Fragment key={item.currency}><dt>Manual · {item.currency}</dt><dd>{money(item.amountMinor, item.currency)}</dd></Fragment>) : <><dt>Manual</dt><dd>—</dd></>}
            </dl>
          </div>
        ))}
      </div>
    </section>

    <section className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-committed-heading">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Expected</p><h3 id="finance-committed-heading">Committed students</h3><p>Soonest committed date first.</p></div><span className={styles.sectionBadge}>{standing.committed.length}</span></div>
      {standing.committed.length ? <div className={styles.tableWrap}><table className={styles.table}>
        <thead><tr><th scope="col">Student</th><th scope="col">Method</th><th scope="col">Fee</th><th scope="col">Committed date</th></tr></thead>
        <tbody>{standing.committed.map((row, index) => <tr key={`${row.name}-${index}`}><td>{row.name}</td><td>{row.method ? sirahMethodLabel(row.method) : "Not chosen"}</td><td>{money(row.feeMinor, row.currency)}</td><td>{row.committedOn ?? "Not stated"}</td></tr>)}</tbody>
      </table></div> : <p className={styles.muted}>No student has committed to a payment date.</p>}
    </section>

    <FxRates rates={rates} period={period.key} canEdit={canEdit} />

    <details className={`ga-admin-workspace-card ${styles.details}`}>
      <summary>Rates and how these figures are worked out</summary>
      <ul className={f.notes}>
        <li>Rates, units per £1: {rates.map(([currency, rate]) => `${currency} ${rate}`).join(" · ")}. Approximate: Stripe&apos;s own exchange rate on each charge decides the GBP that settles.</li>
        {unconverted.length ? <li className={f.negative}>No rate for {unconverted.join(", ")}: those amounts are left out of the GBP figures.</li> : null}
        <li>A month is the billing month, as in billing and on the Overview page: from the {ordinal(period.cycle.billingDay)} to the day before the next {ordinal(period.cycle.billingDay)}, Pakistan time ({period.label}: {windowLabel}).</li>
        <li>Collected for the month is the fee of every TGA student counted in Paid for that billing month, by the month the fee is for, not the day the money arrived: the same figure as the Overview revenue cards, before their refunds. Referral partners&apos; students are on the Partners page; TGA&apos;s share still due is under Coming later.</li>
        <li>Net is Collected less the month&apos;s refunds and its expenses. A full-plan (annual) payment is earned 1/12 a month; the part not yet earned is the &ldquo;annual fees paid ahead&rdquo; note.</li>
        <li>Refunds come off the month they happened: system refunds by when they were verified, manual refunds by their date once marked sent.</li>
        <li>Test orders and records excluded as test or junk are left out of every figure.</li>
      </ul>
    </details>
  </div>;
}
