import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { sirahOverviewCounts } from "@/services/sirah-group.service";
import { SirahFeeMonthCard } from "@/components/sirah/admin-fee-month";
import { currentSirahBillingMonth } from "@/services/sirah-cohort.service";
import { sirahFeeMonthTotals } from "@/services/sirah-fee-month.service";
import { parsePartnerFilter } from "@/lib/sirah/partners";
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
  // for "Paid <month>", "<month> pending" and the revenue card, so all three
  // name the same month and turn over together on the billing day.
  const now = new Date();
  const billing = await currentSirahBillingMonth(now);
  // Match the server-side totals gate.
  const canViewTotals = access.role === "SUPER_ADMIN";
  // Filters the revenue card only; the counts always cover every student.
  const partnerFilter = parsePartnerFilter((await searchParams).partner);
  const [counts, feeMonth] = await Promise.all([
    sirahOverviewCounts(billing.start),
    canViewTotals ? sirahFeeMonthTotals(now, partnerFilter) : null,
  ]);
  const pktDay = (at: Date) =>
    at.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Karachi" });
  const billingRange = `${pktDay(billing.start)} to ${pktDay(new Date(billing.end.getTime() - 1))}`;
  const canViewStudents = access.role !== "COMMUNITY_LEAD";
  const groupTotal = counts.groupAdded + counts.groupNotAdded;
  const addedShare = groupTotal ? Math.round((counts.groupAdded / groupTotal) * 100) : 0;
  const tiles = [
    { label: "Total registered", value: counts.total, hint: "All Sīrah registrations", href: canViewStudents ? "/admin/sirah" : null },
    { label: "Paid", value: counts.paid, hint: "Verified payment received", href: canViewStudents ? "/admin/sirah?payment=PAID" : null },
    { label: "Pending", value: counts.pending, hint: "Registered, payment not yet complete", href: null },
    { label: "Needs attention", value: counts.needsReview, hint: "Receipts to review, checks or failures", href: canViewStudents ? "/admin/sirah/payments" : null },
  ];
  const monthName = billing.monthName;
  tiles.push(
    { label: `Paid ${monthName}`, value: counts.paidThisMonth, hint: `Active paying students with ${monthName} covered`, href: null },
    { label: `${monthName} pending`, value: counts.pendingThisMonth, hint: `Active paying students who still owe ${monthName}`, href: null },
  );
  return (
    <>
      <section className="ga-admin-workspace-card">
        <div className="ga-admin-workspace-head">
          <div>
            <p className="ga-admin-kicker">Current batch</p>
            <h2>Sīrah | Beyond Chronology at a glance</h2>
            <p>
              Live counts from the enrolment records.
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
