import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import { partnerLabel } from "@/lib/sirah/partners";
import { sirahPartnerCodes, sirahPartnerReport } from "@/services/sirah-partners.service";
import { SirahPartnerRevenueTable, partnerSplitLabel } from "@/components/sirah/admin-partners";
import styles from "@/components/sirah/admin-payment-totals.module.css";

export const dynamic = "force-dynamic";

const count = (value: number) => value.toLocaleString("en-GB");

/** Referral partners: each partner's students, their status this billing
 * month, the revenue split, and a CSV to share with the partner. Super Admin
 * and Managers; the revenue split (money totals) is for the Super Admin only,
 * like the Overview revenue card. Read-only. */
export default async function SirahPartnersPage({
  searchParams,
}: {
  searchParams: Promise<{ partner?: string | string[] }>;
}) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN" && access.role !== "MANAGER") redirect("/admin/sirah/overview");
  const canViewTotals = access.role === "SUPER_ADMIN";
  const codes = await sirahPartnerCodes();
  const requested = (await searchParams).partner;
  const code = typeof requested === "string" && codes.includes(requested) ? requested : codes[0];
  if (!code)
    return (
      <section className="ga-admin-workspace-card">
        <h2>Partners</h2>
        <p>No referral partners are configured.</p>
      </section>
    );
  const report = await sirahPartnerReport(code);
  const month = report.monthName;
  return (
    <>
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Referral partners</p>
            <h2>{report.name}</h2>
            <p>
              Students referred by {report.name}, kept apart from TGA&apos;s own
              students on the Overview and the Students list.
              {canViewTotals && <> {partnerSplitLabel(report)}.</>}
            </p>
          </div>
          <a
            className="ga-admin-outline-btn"
            href={`/api/admin/sirah/partners?partner=${encodeURIComponent(code)}`}
          >
            Export {report.name} students (CSV)
          </a>
        </div>
        <nav className={styles.filter} aria-label="Choose a referral partner">
          {codes.map((value) => (
            <a
              key={value}
              href={`/admin/sirah/partners?partner=${encodeURIComponent(value)}`}
              aria-current={value === code ? "true" : undefined}
            >
              {partnerLabel(value)}
            </a>
          ))}
        </nav>
        <p>
          <strong>{count(report.totals.students)}</strong> students ·{" "}
          <strong>{count(report.totals.active)}</strong> active ·{" "}
          {month} paid <strong>{count(report.totals.paid)}</strong> ·{" "}
          {month} pending <strong>{count(report.totals.pending)}</strong> · scholarships{" "}
          <strong>{count(report.totals.scholarships)}</strong>.{" "}
          <a href={`/admin/sirah?partner=${encodeURIComponent(code)}`}>Open in Students</a>
        </p>
      </section>

      {canViewTotals && <section className={styles.panel} aria-labelledby="sirah-partner-revenue-title">
        <div className={styles.head}>
          <div>
            <h3 id="sirah-partner-revenue-title">{month} revenue split</h3>
            <p className={styles.caption}>
              Fees for the {month} billing month collected from {report.name}&apos;s
              students, less refunds recorded this month, split {partnerSplitLabel(report)}.
              Outstanding is the {month} pending students&apos; fees.
            </p>
          </div>
        </div>
        <SirahPartnerRevenueTable report={report} />
      </section>}

      <section className={styles.panel} aria-labelledby="sirah-partner-roster-title">
        <div className={styles.head}>
          <div>
            <h3 id="sirah-partner-roster-title">Students</h3>
            <p className={styles.caption}>
              Amount is what was collected for {month} (paid) or is still owed
              (pending), in the student&apos;s own currency.
            </p>
          </div>
        </div>
        {report.students.length === 0 ? (
          <p className={styles.none}>No students from {report.name} yet.</p>
        ) : (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{report.name} students, {month}</caption>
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
                {report.students.map((student) => (
                  <tr key={student.id}>
                    <th scope="row">
                      <a href={`/admin/sirah?order=${encodeURIComponent(student.reference)}&partner=${encodeURIComponent(code)}`}>{student.name}</a>
                    </th>
                    <td>{student.email}</td>
                    <td>{student.phone || "–"}</td>
                    <td className={styles.num}>{formatSirahMoney(student.feeMinor, student.currency)}</td>
                    <td>{student.status}</td>
                    <td className={styles.num}>
                      {student.amountMinor === null ? "–" : formatSirahMoney(student.amountMinor, student.currency)}
                    </td>
                    <td>{student.method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
