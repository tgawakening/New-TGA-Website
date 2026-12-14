import { formatSirahMoney } from "@/lib/sirah/catalog";
import type { SirahFeeMonthCurrency } from "@/lib/sirah/payment-totals";
import type { SirahPartnerReport } from "@/services/sirah-partners.service";
import styles from "./admin-payment-totals.module.css";

const count = (value: number) => value.toLocaleString("en-GB");

/** A currency's collected revenue split for one partner's students. The rows
 * were filtered to that partner, so its sources hold only that partner. */
export function partnerCurrencySplit(currency: SirahFeeMonthCurrency) {
  const sum = (key: "grossMinor" | "tgaShareMinor" | "partnerShareMinor") =>
    currency.sources.reduce((acc, source) => acc + source[key], 0);
  return { gross: sum("grossMinor"), tgaShare: sum("tgaShareMinor"), partnerShare: sum("partnerShareMinor") };
}

export const partnerSplitLabel = (report: Pick<SirahPartnerReport, "tgaSharePercent">) =>
  report.tgaSharePercent === null
    ? "No split configured: counted as 100% TGA"
    : `TGA ${report.tgaSharePercent}% / partner ${100 - report.tgaSharePercent}%`;

/** Revenue by currency for one partner: gross collected, TGA share, partner
 * share, and what is still outstanding this billing month. */
export function SirahPartnerRevenueTable({ report }: { report: SirahPartnerReport }) {
  if (!report.revenue.length)
    return <p className={styles.none}>No paying students from {report.name} in {report.monthName}.</p>;
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>
          {report.name} {report.monthName} revenue by currency
        </caption>
        <thead>
          <tr>
            <th scope="col">Currency</th>
            <th scope="col" className={styles.num}>Paid</th>
            <th scope="col" className={styles.num}>Gross</th>
            <th scope="col" className={styles.num}>TGA share</th>
            <th scope="col" className={styles.num}>Partner share</th>
            <th scope="col" className={styles.num}>Pending</th>
            <th scope="col" className={styles.num}>Outstanding</th>
          </tr>
        </thead>
        <tbody>
          {report.revenue.map((currency) => {
            const split = partnerCurrencySplit(currency);
            const money = (minor: number) => formatSirahMoney(minor, currency.currency);
            return (
              <tr key={currency.currency}>
                <th scope="row">{currency.currency}</th>
                <td className={styles.num}>{count(currency.paidStudents)}</td>
                <td className={styles.num}>{money(split.gross)}</td>
                <td className={styles.num}>{money(split.tgaShare)}</td>
                <td className={styles.num}>{money(split.partnerShare)}</td>
                <td className={styles.num}>{count(currency.pendingStudents)}</td>
                <td className={styles.num}>{money(currency.outstandingMinor)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Overview "Partners" section: referral-partner students, kept out of the
 * main cards above, one row per partner with students. Read-only. The revenue
 * column is for the Super Admin only (`showRevenue`), like the revenue card.
 */
export function SirahPartnersSection({
  reports,
  monthName,
  showRevenue,
}: {
  reports: SirahPartnerReport[];
  monthName: string;
  showRevenue: boolean;
}) {
  return (
    <section className={styles.panel} aria-labelledby="sirah-partners-title">
      <div className={styles.head}>
        <div>
          <h3 id="sirah-partners-title">Partners</h3>
          <p className={styles.caption}>
            Students referred by a collaborator. They are not in the counts
            above, which cover TGA&apos;s own students.
            {showRevenue && (
              <>
                {" "}Revenue is the {monthName} fees collected from each
                partner&apos;s students, split between TGA and the partner.
              </>
            )}
          </p>
        </div>
        <a className="ga-admin-outline-btn" href="/admin/sirah/partners">
          Open Partners
        </a>
      </div>
      {reports.length === 0 ? (
        <p className={styles.none}>No referral-partner students yet.</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>Referral partners, {monthName}</caption>
            <thead>
              <tr>
                <th scope="col">Partner</th>
                <th scope="col" className={styles.num}>Students</th>
                <th scope="col" className={styles.num}>{monthName} paid</th>
                <th scope="col" className={styles.num}>{monthName} pending</th>
                {showRevenue && <th scope="col">Revenue (gross · TGA share · partner share)</th>}
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.code}>
                  <th scope="row">
                    <a href={`/admin/sirah/partners?partner=${encodeURIComponent(report.code)}`}>{report.name}</a>
                  </th>
                  <td className={styles.num}>{count(report.totals.students)}</td>
                  <td className={styles.num}>{count(report.totals.paid)}</td>
                  <td className={styles.num}>{count(report.totals.pending)}</td>
                  {showRevenue && <td>
                    {report.revenue.length === 0
                      ? "–"
                      : report.revenue.map((currency) => {
                          const split = partnerCurrencySplit(currency);
                          const money = (minor: number) => formatSirahMoney(minor, currency.currency);
                          return (
                            <div key={currency.currency}>
                              {money(split.gross)} · TGA {money(split.tgaShare)} · partner {money(split.partnerShare)}
                            </div>
                          );
                        })}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
