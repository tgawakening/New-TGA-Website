import { formatSirahMoney } from "@/lib/sirah/catalog";
import type { SirahFeeMonthCurrency } from "@/lib/sirah/payment-totals";
import type {
  SirahPartnerMonthStatus,
  SirahPartnerReport,
  SirahPartnerStudent,
} from "@/services/sirah-partners.service";
import styles from "./admin-partners.module.css";

const count = (value: number) => value.toLocaleString("en-GB");
const students = (value: number) => `${count(value)} ${value === 1 ? "student" : "students"}`;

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

/** Revenue split for one partner, one card per currency: gross collected,
 * TGA share and partner share, with what is still outstanding this billing
 * month underneath. Super Admin only (the caller gates it). */
export function SirahPartnerRevenueSplit({ report }: { report: SirahPartnerReport }) {
  if (!report.revenue.length)
    return <p className={styles.none}>No paying students from {report.name} in {report.monthName}.</p>;
  return (
    <div className={styles.splitGrid}>
      {report.revenue.map((currency) => {
        const split = partnerCurrencySplit(currency);
        const money = (minor: number) => formatSirahMoney(minor, currency.currency);
        return (
          <article key={currency.currency} className={styles.currency} aria-label={`${currency.currency} revenue split`}>
            <span className={styles.code}>{currency.currency}</span>
            <dl className={styles.figures}>
              <div className={styles.figure}>
                <dt>Gross collected</dt>
                <dd>{money(split.gross)}</dd>
              </div>
              <div className={styles.figure}>
                <dt>TGA share</dt>
                <dd>{money(split.tgaShare)}</dd>
              </div>
              <div className={`${styles.figure} ${styles.figurePartner}`}>
                <dt>Partner share</dt>
                <dd>{money(split.partnerShare)}</dd>
              </div>
            </dl>
            <p className={styles.currencyFoot}>
              Paid by <strong>{students(currency.paidStudents)}</strong>
              {currency.refundedMinor > 0 && <> after {money(currency.refundedMinor)} refunded</>} · Outstanding{" "}
              <strong>{money(currency.outstandingMinor)}</strong> from {students(currency.pendingStudents)}
            </p>
          </article>
        );
      })}
    </div>
  );
}

const BADGE: Record<SirahPartnerMonthStatus, string> = {
  Paid: styles.badgePaid,
  Pending: styles.badgePending,
  Scholarship: styles.badgeScholarship,
  "Not active": styles.badgeInactive,
};

/** One partner's student roster: name, contact, agreed fee, and this
 * billing month's status, amount and method. */
export function SirahPartnerRoster({
  report,
  code,
}: {
  report: Pick<SirahPartnerReport, "name" | "monthName" | "students">;
  code: string;
}) {
  const month = report.monthName;
  if (report.students.length === 0) return <p className={styles.none}>No students from {report.name} yet.</p>;
  return (
    <div className={styles.tableFrame} role="region" aria-label={`${report.name} students`} tabIndex={0}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>
          {report.name} students, {month}
        </caption>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Phone</th>
            <th scope="col" className={styles.num}>Agreed fee</th>
            <th scope="col">{month} status</th>
            <th scope="col" className={styles.num}>Amount</th>
            <th scope="col">Method</th>
          </tr>
        </thead>
        <tbody>
          {report.students.map((student: SirahPartnerStudent) => (
            <tr key={student.id}>
              <th scope="row">
                <a
                  href={`/admin/sirah?order=${encodeURIComponent(student.reference)}&partner=${encodeURIComponent(code)}`}
                >
                  {student.name}
                </a>
              </th>
              <td className={styles.email}>{student.email}</td>
              <td className={student.phone ? undefined : styles.muted}>{student.phone || "–"}</td>
              <td className={styles.num}>{formatSirahMoney(student.feeMinor, student.currency)}</td>
              <td>
                <span className={`${styles.badge} ${BADGE[student.status]}`}>{student.status}</span>
              </td>
              <td className={styles.num}>
                {student.amountMinor === null ? (
                  <span className={styles.muted}>–</span>
                ) : (
                  formatSirahMoney(student.amountMinor, student.currency)
                )}
              </td>
              <td className={student.method ? undefined : styles.muted}>{student.method || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
