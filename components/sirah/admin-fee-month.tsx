import { formatSirahMoney } from "@/lib/sirah/catalog";
import { PARTNER_FILTERS, partnerByCode, partnerLabel } from "@/lib/sirah/partners";
import { sirahMethodLabel, type SirahFeeMonthCurrency } from "@/lib/sirah/payment-totals";
import styles from "./admin-payment-totals.module.css";

const count = (value: number) => value.toLocaleString("en-GB");
const students = (value: number) => `${count(value)} ${value === 1 ? "student" : "students"}`;

/** The referral partners' total share of a currency's collected money. The
 * TGA-net line and the source breakdown show only when this is above zero;
 * otherwise TGA net equals collected and the line would only repeat it. */
export const currencyPartnerShareMinor = (currency: SirahFeeMonthCurrency) =>
  currency.sources.reduce((sum, source) => sum + source.partnerShareMinor, 0);

/**
 * Overview revenue card: fees booked for the current billing month, collected
 * (the "Paid <month>" students) against outstanding (the "<month> pending"
 * students), by currency and then payment method, with the collected money
 * split between TGA and any referral partner. Read-only display.
 */
export function SirahFeeMonthCard({
  monthName,
  rangeLabel,
  currencies,
  partnerFilter,
}: {
  monthName: string;
  /** e.g. "7 December to 6 January". */
  rangeLabel: string;
  currencies: SirahFeeMonthCurrency[];
  /** The active filter, from parsePartnerFilter. */
  partnerFilter: string;
}) {
  return (
    <section className={styles.panel} aria-labelledby="sirah-fee-month-title">
      <div className={styles.head}>
        <div>
          <h3 id="sirah-fee-month-title">{monthName} revenue</h3>
          <p className={styles.caption}>
            Monthly fees for the {monthName} billing month ({rangeLabel},
            Pakistan time), counted by the month the fee is for, not the day the
            money arrived. Collected is the students in Paid {monthName}, less
            refunds recorded this month; where a currency has referral-partner
            students, TGA net revenue is what remains after the partners&apos;
            shares; outstanding is the students in{" "}
            {monthName} pending. Received payments by date are on{" "}
            <a href="/admin/sirah/payments">Payments and reviews</a>.
          </p>
        </div>
        <a className="ga-admin-outline-btn" href="/api/admin/sirah/fee-month">
          Export {monthName} fees (CSV)
        </a>
      </div>

      <nav className={styles.filter} aria-label="Filter revenue by referral source">
        {PARTNER_FILTERS.map(({ value, label }) => (
          <a
            key={value}
            href={`/admin/sirah/overview?partner=${value}#sirah-fee-month-title`}
            aria-current={value === partnerFilter ? "true" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>

      {currencies.length === 0 ? (
        <p className={styles.none}>
          {partnerFilter === "all"
            ? "No active paying students in this billing month."
            : "No active paying students from this source in this billing month."}
        </p>
      ) : (
        <div className={styles.grid}>
          {currencies.map((currency) => {
            const refunds = currency.refundedMinor > 0;
            const partnerSplit = currencyPartnerShareMinor(currency) > 0;
            const money = (minor: number) => formatSirahMoney(minor, currency.currency);
            return (
              <article key={currency.currency} className={styles.card}>
                <div className={styles.cardHead}>
                  <span className={styles.code}>{currency.currency}</span>
                  <span className={styles.big}>{money(currency.collectedMinor)}</span>
                  <span className={styles.sub}>
                    Collected from {students(currency.paidStudents)}
                    {refunds && <> after {money(currency.refundedMinor)} refunded</>}
                  </span>
                  <span className={styles.sub}>
                    Outstanding: <strong>{money(currency.outstandingMinor)}</strong> from{" "}
                    {students(currency.pendingStudents)}
                  </span>
                  {partnerSplit && (
                    <span className={styles.net}>
                      <span className={styles.sub}>TGA net revenue</span>
                      <span className={styles.big}>{money(currency.tgaNetMinor)}</span>
                    </span>
                  )}
                </div>
                {partnerSplit && <div className={styles.scroll}>
                  <table className={styles.table}>
                    <caption className={styles.srOnly}>
                      {currency.currency} {monthName} collected revenue by referral source
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Source</th>
                        <th scope="col" className={styles.num}>Paid</th>
                        <th scope="col" className={styles.num}>Gross</th>
                        <th scope="col" className={styles.num}>TGA share</th>
                        <th scope="col" className={styles.num}>Partner share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currency.sources.map((source) => {
                        const partner = partnerByCode(source.partnerCode);
                        return (
                          <tr key={source.partnerCode ?? "direct"}>
                            <th scope="row">
                              {partnerLabel(source.partnerCode)}
                              {partner && ` ${partner.tgaSharePercent}/${100 - partner.tgaSharePercent}`}
                            </th>
                            <td className={styles.num}>{count(source.paidStudents)}</td>
                            <td className={styles.num}>{money(source.grossMinor)}</td>
                            <td className={styles.num}>{money(source.tgaShareMinor)}</td>
                            <td className={styles.num}>
                              {source.partnerCode ? money(source.partnerShareMinor) : "–"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>}
                <table className={styles.table}>
                  <caption className={styles.srOnly}>
                    {currency.currency} {monthName} fees by method
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Method</th>
                      <th scope="col" className={styles.num}>Paid</th>
                      <th scope="col" className={styles.num}>Collected</th>
                      {refunds && <th scope="col" className={styles.num}>Refunded</th>}
                      <th scope="col" className={styles.num}>Pending</th>
                      <th scope="col" className={styles.num}>Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currency.methods.map((row) => (
                      <tr key={row.method}>
                        <th scope="row">{sirahMethodLabel(row.method)}</th>
                        <td className={styles.num}>{count(row.paidStudents)}</td>
                        <td className={styles.num}>{money(row.collectedMinor)}</td>
                        {refunds && (
                          <td className={styles.num}>{row.refundedMinor ? money(row.refundedMinor) : "–"}</td>
                        )}
                        <td className={styles.num}>{count(row.pendingStudents)}</td>
                        <td className={styles.num}>{money(row.outstandingMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total {currency.currency}</th>
                      <td className={styles.num}>{count(currency.paidStudents)}</td>
                      <td className={styles.num}>{money(currency.collectedMinor)}</td>
                      {refunds && <td className={styles.num}>{money(currency.refundedMinor)}</td>}
                      <td className={styles.num}>{count(currency.pendingStudents)}</td>
                      <td className={styles.num}>{money(currency.outstandingMinor)}</td>
                    </tr>
                  </tfoot>
                </table>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
