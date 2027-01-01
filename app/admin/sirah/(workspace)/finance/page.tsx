import { Fragment } from "react";
import { requireFinanceAccess } from "@/lib/sirah/finance-access";
import { pakistanCalendarDate } from "@/lib/sirah/cohort-dates";
import { Expenses, FxRates, ManualRefunds, PartnerRemittances, TeacherSplits } from "@/components/sirah/finance-records";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { previousMonth } from "@/lib/sirah/course-revenue-period";
import { ordinal } from "@/lib/sirah/billing-cycle";
import { FINANCE_ACCOUNT_LABELS, FINANCE_ACCOUNTS, formatGbp, teacherSplit } from "@/lib/sirah/finance";
import { sirahMethodLabel } from "@/lib/sirah/payment-totals";
import { financeMonthComparison, financePendingExpected, financeRevenuePartners } from "@/services/finance.service";
import { FinanceStatementTable } from "@/components/sirah/finance-statement";
import { FinanceGlancePanel } from "@/components/sirah/finance-glance";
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
 * Super Admin and Admin only (requireFinanceAccess); Managers are redirected. */
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ period?: string | string[]; notice?: string | string[]; error?: string | string[] }> }) {
  const { role, roleLabel } = await requireFinanceAccess();
  // Records are kept by the Super Admin and Admins (the only viewers; actions re-check).
  const canEdit = role === "SUPER_ADMIN";
  const params = await searchParams;
  const notice = typeof params.notice === "string" ? params.notice.slice(0, 200) : null;
  const error = typeof params.error === "string" ? params.error.slice(0, 200) : null;
  const now = new Date();
  const [{ view, statement, previous, previousLabel, comparison, unconverted: compared }, standing, partners] = await Promise.all([
    financeMonthComparison(typeof params.period === "string" ? params.period : undefined, now),
    financePendingExpected(now),
    financeRevenuePartners(),
  ]);
  // At a glance comes from the same month view as the teacher Earnings page (financeMonthView).
  const { period, report, expenses, collected, glance } = view;
  const { gbp } = report;
  const { monthName, operatingGbp, teacherPayGbp } = glance;
  // The split for planning reads the month's recognised revenue. Advances never enter it.
  const partnerGbp = report.accounts.find(item => item.account === "PARTNER")?.gbp.recognised ?? 0;
  const splits = partners.map(host => ({
    email: host.email,
    partnerGbp,
    ...teacherSplit({ recognisedGbp: gbp.recognised, refundsGbp: gbp.refunds, expensesGbp: operatingGbp, percent: host.percent }),
  }));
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
  const unconverted = [...new Set([...compared, ...standing.unconverted])];
  const dated = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Karachi" });
  const windowDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi" });
  const windowLabel = `${windowDay.format(period.start)} to ${windowDay.format(new Date(period.end.getTime() - 1))}`;

  return <div className={styles.report}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>{roleLabel}{canEdit ? "" : " · read-only"}</p><h2>Finance · Monthly revenue</h2><p>One statement for each month, next to the month before, with where the difference came from.</p></div>
    </header>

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

    <FinanceStatementTable {...{ statement, previous, previousLabel, comparison }} label={period.label} open={period.key === period.current} unconverted={compared} advanceHeldGbp={gbp.advanceHeld} />

    <section className={`ga-admin-workspace-card ${f.glance}`} aria-labelledby="finance-glance-heading">
      <p className={styles.eyebrow}>At a glance · {period.label}</p>
      <h3 id="finance-glance-heading">Received so far</h3>
      <p className={f.glanceNote}>Only money already collected, so this net is lower than the statement&apos;s while fees are still to come.</p>
      <FinanceGlancePanel glance={glance} netNote="What's left after refunds and expenses — yours to spend." splitExpenses classes={{
        headline: f.glanceHeadline, pair: f.glancePair, small: f.glanceSmall, big: f.glanceBig, mid: f.glanceMid,
        note: f.glanceNote, lines: f.glanceLines, net: f.glanceNet, negative: f.negative, advanceNote: f.glanceNote,
      }} />
    </section>

    <section className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-accounts-heading">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{period.label} · by account</p><h3 id="finance-accounts-heading">Where the money landed</h3><p>Original currencies, with the GBP equivalent under any non-GBP amount.</p></div></div>
      <div className={styles.tableWrap}><table className={`${styles.table} ${f.accounts}`}>
        <thead><tr><th scope="col">Account</th><th scope="col">Collected<small>Monthly fees paid for {monthName}</small></th><th scope="col">Refunds<small>Deducted in the month they happened</small></th></tr></thead>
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
      <p className={styles.tableFootnote}>Collected is TGA&apos;s own monthly students&apos; fees for the month, by the account the payment for that month landed in. Refunds include manual refunds marked sent.</p>
    </section>

    <ManualRefunds rows={report.records.manualRefunds} period={period.key} today={pakistanCalendarDate(now)} canEdit={canEdit} />
    <PartnerRemittances rows={report.records.remittances} upcoming={report.records.upcomingRemittances} period={period.key} canEdit={canEdit} />
    <Expenses rows={expenses} totals={{ OPERATING: operatingGbp, TEACHER_PAY: teacherPayGbp }} period={period.key} canEdit={canEdit} />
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
        <li>Collected for the month is the monthly fee of every TGA monthly student who has paid for that billing month, before refunds. Payments are matched to months in order: a student&apos;s first payment covers their first month, the second the next, and so on, so an early or late fee counts in the month it is for, not the day it arrived. Full-plan (annual) payments are left out of Collected. Referral partners&apos; students are on the Partners page; TGA&apos;s share still due is under Coming later.</li>
        <li>The statement&apos;s Gross is our own monthly students&apos; fees for the month (collected, pending and coming later) plus TGA&apos;s share from referral partners (remitted and still due). Less refunds and operating expenses it is Net before teacher; less teacher pay it is TGA net. Both months use today&apos;s rates, so a difference is never caused by the exchange rate.</li>
        <li>Partner share is the larger of what the partner remitted and TGA&apos;s share of its students&apos; fees. For a past month that share is worked out from today&apos;s student records, so it can move if students have joined or left since.</li>
        <li>&ldquo;Received so far&rdquo; is Collected less the month&apos;s refunds, operating expenses and teacher pay. A full-plan (annual) payment is earned 1/12 a month; the part not yet earned is the &ldquo;annual fees paid ahead&rdquo; note.</li>
        <li>Refunds come off the month they happened: system refunds by when they were verified, manual refunds by their date once marked sent.</li>
        <li>Test orders and records excluded as test or junk are left out of every figure.</li>
      </ul>
    </details>
  </div>;
}
