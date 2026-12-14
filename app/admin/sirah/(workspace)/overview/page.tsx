import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { sirahOverviewCounts } from "@/services/sirah-group.service";
import { SirahFeeMonthCard } from "@/components/sirah/admin-fee-month";
import { currentSirahBillingMonth } from "@/services/sirah-cohort.service";
import { sirahFeeMonthTotals } from "@/services/sirah-fee-month.service";
import { sirahPartnerReports } from "@/services/sirah-partners.service";
import { SirahPartnersSection } from "@/components/sirah/admin-partners";
import { parsePartnerFilter } from "@/lib/sirah/partners";
import { sirahOverviewReconcileCaption, sirahOverviewTiles } from "@/lib/sirah/overview-tiles";
import styles from "@/components/sirah/admin-overview.module.css";

export const dynamic = "force-dynamic";

const number = (value: number) => value.toLocaleString("en-GB");

export default async function SirahOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ partner?: string | string[] }>;
}) {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  // One billing month (the cohort billing day to the next, Pakistan time)
  // for "<month> pending" and the revenue card, so both name the same month
  // and turn over together on the billing day.
  const now = new Date();
  const billing = await currentSirahBillingMonth(now);
  // Match the server-side totals gate.
  const canViewTotals = access.role === "SUPER_ADMIN";
  // The Partners section and page: Super Admin and Managers.
  const canViewPartners = access.role === "SUPER_ADMIN" || access.role === "MANAGER";
  // Filters the revenue card only. The counts are TGA's own (direct)
  // students; referral-partner students are in the Partners section.
  const partnerFilter = parsePartnerFilter((await searchParams).partner);
  const [counts, feeMonth, partners] = await Promise.all([
    sirahOverviewCounts(billing.start, "direct"),
    canViewTotals ? sirahFeeMonthTotals(now, partnerFilter) : null,
    canViewPartners ? sirahPartnerReports(now) : null,
  ]);
  const pktDay = (at: Date) =>
    at.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Karachi" });
  const billingRange = `${pktDay(billing.start)} to ${pktDay(new Date(billing.end.getTime() - 1))}`;
  const canViewStudents = access.role !== "COMMUNITY_LEAD";
  const groupTotal = counts.groupAdded + counts.groupNotAdded;
  const addedShare = groupTotal ? Math.round((counts.groupAdded / groupTotal) * 100) : 0;
  const tiles = sirahOverviewTiles(counts, billing.monthName, canViewStudents);
  return (
    <>
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Current batch</p>
            <h2>Sīrah | Beyond Chronology at a glance</h2>
            <p>
              Live counts of TGA&apos;s own students from the enrolment
              records. Students referred by a partner are counted separately
              {canViewPartners ? " under Partners below" : ""}.
              {(access.role === "SUPER_ADMIN" || access.role === "MANAGER") &&
                counts.excluded > 0 && (
                <>
                  {" "}
                  {number(counts.excluded)} test{" "}
                  {counts.excluded === 1 ? "record is" : "records are"} excluded
                  from these counts.{" "}
                  <a href="/admin/sirah?excluded=only">View excluded</a>
                </>
              )}
              {access.role === "SUPER_ADMIN" && counts.archived > 0 && (
                <>
                  {" "}
                  {number(counts.archived)} deleted{" "}
                  {counts.archived === 1 ? "record is" : "records are"} in the
                  archive awaiting permanent deletion.{" "}
                  <a href="/admin/sirah?archived=only">View archive</a>
                </>
              )}
            </p>
          </div>
        </div>
        <div className={styles.grid}>
          {tiles.map((tile) => {
            const body = (
              <>
                <span className={styles.label}>{tile.label}</span>
                <span className={styles.value}>{number(tile.value)}</span>
                <span className={styles.hint}>{tile.hint}</span>
              </>
            );
            return tile.href ? (
              <a key={tile.label} href={tile.href} className={styles.tile}>
                {body}
              </a>
            ) : (
              <div key={tile.label} className={styles.tile}>
                {body}
              </div>
            );
          })}
        </div>
        <p className={styles.reconcile}>{sirahOverviewReconcileCaption(billing.monthName)}</p>
        <div className={styles.groupCard}>
          <div className={styles.groupHead}>
            <h3>Course group (paid, active students)</h3>
            {canViewStudents && <a className="ga-admin-outline-btn" href="/admin/sirah?group=NOT_ADDED&payment=PAID">
              Show not yet added
            </a>}
          </div>
          <div
            className={styles.meter}
            role="img"
            aria-label={`${counts.groupAdded} of ${groupTotal} paid students added to the course group`}
          >
            <span className={styles.meterAdded} style={{ width: `${addedShare}%` }} />
          </div>
          <div className={styles.legend}>
            <span>
              <i className={styles.dot} aria-hidden="true" /> Added: <strong>{number(counts.groupAdded)}</strong>
            </span>
            <span>
              <i className={`${styles.dot} ${styles.dotMuted}`} aria-hidden="true" /> Not added: <strong>{number(counts.groupNotAdded)}</strong>
            </span>
          </div>
        </div>
      </section>
      {partners && (
        <SirahPartnersSection
          reports={canViewTotals ? partners : partners.map((report) => ({ ...report, revenue: [] }))}
          monthName={billing.monthName}
          showRevenue={canViewTotals}
        />
      )}
      {feeMonth && (
        <SirahFeeMonthCard
          monthName={feeMonth.monthName}
          rangeLabel={billingRange}
          currencies={feeMonth.currencies}
          partnerFilter={partnerFilter}
        />
      )}
    </>
  );
}
