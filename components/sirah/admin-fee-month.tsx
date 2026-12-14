import { formatSirahMoney } from "@/lib/sirah/catalog";
import { sirahMethodLabel, type SirahFeeMonthCurrency } from "@/lib/sirah/payment-totals";
import styles from "./admin-payment-totals.module.css";

const count = (value: number) => value.toLocaleString("en-GB");
const students = (value: number) => `${count(value)} ${value === 1 ? "student" : "students"}`;

/**
 * Overview revenue card: fees booked for the current billing month, collected
 * (the "Paid <month>" students) against outstanding (the "<month> pending"
 * students), by currency and then payment method. TGA's own (direct)
 * students only: the caller passes direct totals, and referral partners'
 * revenue is on the Partners page. Read-only display.
 */
export function SirahFeeMonthCard({
  monthName,
  rangeLabel,
  currencies,
}: {
  monthName: string;
  /** e.g. "7 December to 6 January". */
  rangeLabel: string;
  /** Direct (TGA) students' totals, from sirahFeeMonthTotals(now, "direct"). */
  currencies: SirahFeeMonthCurrency[];
}) {
  return (
    <section className={styles.panel} aria-labelledby="sirah-fee-month-title">
      <div className={styles.head}>
        <div>
          <h3 id="sirah-fee-month-title">{monthName} revenue</h3>
          <p className={styles.caption}>
            Monthly fees from TGA&apos;s own students for the {monthName}{" "}
            billing month ({rangeLabel}, Pakistan time), counted by the month
            the fee is for, not the day the money arrived. Collected is the
            students in Paid {monthName}, less refunds recorded this month;
            outstanding is the students in {monthName} pending. Referral-partner
            students are on <a href="/admin/sirah/partners">Partners</a>, and the
            CSV lists every student with their referral partner. Received
            payments by date are on{" "}
            <a href="/admin/sirah/payments">Payments and reviews</a>.
          </p>
        </div>
        <a className="ga-admin-outline-btn" href="/api/admin/sirah/fee-month">
          Export {monthName} fees (CSV)
        </a>
      </div>

      {currencies.length === 0 ? (
        <p className={styles.none}>No active paying students in this billing month.</p>
      ) : (
        <div className={styles.grid}>
          {currencies.map((currency) => {
            const refunds = currency.refundedMinor > 0;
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
                </div>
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
