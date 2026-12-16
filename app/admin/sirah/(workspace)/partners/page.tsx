import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { partnerLabel } from "@/lib/sirah/partners";
import { sirahPartnerCodes, sirahPartnerReport } from "@/services/sirah-partners.service";
import {
  SirahPartnerRevenueSplit,
  SirahPartnerRoster,
  partnerSplitLabel,
} from "@/components/sirah/admin-partners";
import styles from "@/components/sirah/admin-partners.module.css";

export const dynamic = "force-dynamic";

const count = (value: number) => value.toLocaleString("en-GB");

/** Referral partners: one report per partner, laid out so it can be shown to
 * the partner's owner: header and CSV, student counts, the revenue split, and
 * the student roster. Super Admin and Admin; the revenue split (money
 * totals) is for the Super Admin only. Managers and Community Leads are sent
 * to the Overview. Read-only. */
export default async function SirahPartnersPage({
  searchParams,
}: {
  searchParams: Promise<{ partner?: string | string[] }>;
}) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (!access.fullStudentAccess) redirect("/admin/sirah/overview");
  const canViewTotals = access.role === "SUPER_ADMIN";
  const codes = await sirahPartnerCodes();
  const requested = (await searchParams).partner;
  const code = typeof requested === "string" && codes.includes(requested) ? requested : codes[0];
  if (!code)
    return (
      <section className={styles.panel}>
        <p className={styles.kicker}>Referral partners</p>
        <h2 className={styles.title}>Partners</h2>
        <p className={styles.lede}>No referral partners are configured.</p>
      </section>
    );
  const report = await sirahPartnerReport(code);
  const month = report.monthName;
  const stats = [
    { label: "Students", value: report.totals.students },
    { label: "Active", value: report.totals.active },
    { label: `${month} paid`, value: report.totals.paid },
    { label: `${month} pending`, value: report.totals.pending },
    { label: "Scholarships", value: report.totals.scholarships },
  ];
  return (
    <div className={styles.report}>
      <section className={styles.panel} aria-labelledby="sirah-partner-title">
        <div className={styles.header}>
          <div>
            <p className={styles.kicker}>Referral partner report</p>
            <h2 id="sirah-partner-title" className={styles.title}>
              {report.name}
            </h2>
            <p className={styles.lede}>
              Students referred by {report.name} to Sīrah | Beyond Chronology and
              their {month} fees, kept apart from TGA&apos;s own students.
            </p>
          </div>
          <a
            className="ga-admin-outline-btn"
            href={`/api/admin/sirah/partners?partner=${encodeURIComponent(code)}`}
          >
            Export {report.name} students (CSV)
          </a>
        </div>
        {codes.length > 1 && (
          <nav className={styles.picker} aria-label="Choose a referral partner">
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
        )}
        <dl className={styles.stats}>
          {stats.map((stat) => (
            <div key={stat.label} className={styles.stat}>
              <dt>{stat.label}</dt>
              <dd>{count(stat.value)}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.statsFoot}>
          <a href={`/admin/sirah?partner=${encodeURIComponent(code)}`}>Open {report.name} in Students</a>
        </p>
      </section>

      {canViewTotals && (
        <section className={styles.panel} aria-labelledby="sirah-partner-revenue-title">
          <div className={styles.sectionHead}>
            <h3 id="sirah-partner-revenue-title">{month} revenue split</h3>
            <span className={styles.splitTag}>{partnerSplitLabel(report)}</span>
          </div>
          <p className={styles.caption}>
            Fees for the {month} billing month collected from {report.name}&apos;s
            students, less refunds recorded this month, split between TGA and{" "}
            {report.name}. Outstanding is the {month} pending students&apos; fees.
          </p>
          <SirahPartnerRevenueSplit report={report} />
        </section>
      )}

      <section className={styles.panel} aria-labelledby="sirah-partner-roster-title">
        <div className={styles.sectionHead}>
          <h3 id="sirah-partner-roster-title">Students</h3>
        </div>
        <p className={styles.caption}>
          Amount is what was collected for {month} (paid) or is still owed
          (pending), in the student&apos;s own currency.
        </p>
        <SirahPartnerRoster report={report} code={code} />
      </section>
    </div>
  );
}
