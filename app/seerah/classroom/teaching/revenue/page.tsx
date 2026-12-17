import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { SIRAH_TITLE, formatSirahMoney } from "@/lib/sirah/catalog";
import { karachiMonth, previousMonth, reportPeriod } from "@/lib/sirah/course-revenue-period";
import { sirahMethodLabel } from "@/lib/sirah/payment-totals";
import { GBP_TO_PKR_APPROX } from "@/lib/pricing";
import { loadShell, ShellPage, TEACHER_FIRST } from "@/components/app/shell-page";
import { ComingSoon } from "@/components/app/coming-soon";
import { TeacherEarningsView } from "@/components/indigo/classroom/teacher-earnings-view";
import { sirahTeacherEarnings, teacherEarningsAccess, teacherEarningsOpen } from "@/services/teacher-earnings.service";
import c from "@/components/indigo/classroom/classroom.module.css";
import t from "@/components/indigo/classroom/teaching.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `My earnings | ${SIRAH_TITLE}`,
  robots: { index: false, follow: false },
};

/* Teacher earnings: the money received in the teacher's OWN cohorts (the
 * cohorts of the live sessions assigned to them), after refunds, per currency
 * and per month (the current month by default), their share of it and any
 * outstanding advance. Server-side gate, checked on every request before
 * anything is read: the Super Admin, or a signed-in teacher whose active Zoom
 * host is marked as a revenue partner. Everyone else gets sign-in or a 404.
 * A teacher can only ever load their own host (the ?host= parameter is
 * matched against their own hosts), never another teacher's cohorts or
 * org-wide totals. Only totals and student counts reach the page: no student
 * names, emails or references. Figures come from the admin course report and
 * the Overview billing-month card, filtered to the teacher's cohorts. */

/** Editable starting rates, 1 unit in GBP. PKR follows the site's own pricing rate. */
const DEFAULT_GBP_RATES: Record<string, string> = {
  PKR: (1 / GBP_TO_PKR_APPROX).toFixed(5),
  USD: "0.75",
  EUR: "0.86",
  INR: "0.0089",
  BDT: "0.0062",
  AFN: "0.011",
};

const money = (minor: number, currency: string) => {
  try { return formatSirahMoney(minor, currency); } catch { return `${currency} ${minor}`; }
};

function monthOptions(now: Date) {
  const months: { key: string; label: string }[] = [];
  let month = karachiMonth(now);
  for (let i = 0; i < 12; i++) {
    months.push({ key: month, label: reportPeriod(month, now).label });
    month = previousMonth(month);
  }
  return months;
}

export default async function TeacherEarningsPage({ searchParams }: { searchParams?: Promise<{ period?: string; host?: string }> } = {}) {
  const identity = await getSessionIdentity();
  const access = await teacherEarningsAccess(identity);
  if (!access.allowed) {
    if (!identity) redirect("/login");
    notFound();
  }
  if (!teacherEarningsOpen(access)) {
    return (
      <ShellPage activeId="earnings" shell={await loadShell(TEACHER_FIRST)}>
        <ComingSoon feature="earnings" view="teacher" />
      </ShellPage>
    );
  }
  const now = new Date();
  const query = (await searchParams) ?? {};
  // The current month unless another month (or All time) is chosen.
  const period = reportPeriod(query.period ?? karachiMonth(now), now);
  // A teacher's access.hosts holds only their own partner host(s); the Super Admin's holds every partner.
  const host = access.hosts.find(item => item.id === query.host) ?? access.hosts[0] ?? null;
  const earnings = await sirahTeacherEarnings(period, host, now);
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Karachi" });
  const pktDay = (at: Date) => at.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Karachi" });
  const months = monthOptions(now);
  const received = earnings.rows.map(row => ({ currency: row.currency, amountMinor: row.receivedMinor })).filter(item => item.amountMinor);
  const refunds = earnings.rows.map(row => ({ currency: row.currency, amountMinor: row.refundedMinor })).filter(item => item.amountMinor);
  const noCohort = Boolean(host) && !earnings.cohorts.length;

  return (
    <ShellPage activeId="earnings" shell={await loadShell(TEACHER_FIRST)}>
    <div className={c.page} data-stagger>
        <section className={t.hero} aria-labelledby="earnings-title">
          <div>
            <p className={t.eyebrow}>Teaching · Earnings</p>
            <h1 id="earnings-title" className={t.title}>My earnings</h1>
            <p className={t.lede}>
              {host && access.viewer === "SUPER_ADMIN" ? `${host.email}'s` : "Your"} share of what {earnings.title ?? "the course"} received
              {earnings.cohorts.length ? <> in {earnings.cohorts.length === 1 ? "the cohort" : "the cohorts"} {host && access.viewer === "SUPER_ADMIN" ? "they teach" : "you teach"} ({earnings.cohorts.join(", ")})</> : null}, after refunds, less any outstanding advance.
            </p>
          </div>
          <form method="get" className={t.periodForm}>
            {access.hosts.length > 1 ? (
              <label className={t.field}>
                Teacher
                <select name="host" defaultValue={host?.id}>
                  {access.hosts.map(item => <option key={item.id} value={item.id}>{item.email}</option>)}
                </select>
              </label>
            ) : host ? <input type="hidden" name="host" value={host.id} /> : null}
            <label className={t.field}>
              Month
              <select name="period" defaultValue={period.key}>
                {months.map(month => <option key={month.key} value={month.key}>{month.label}{month.key === period.current ? " (this month)" : ""}</option>)}
                <option value="all">All time</option>
              </select>
            </label>
            <button type="submit" className={t.btnGhost}>Show</button>
          </form>
        </section>

        {!host ? (
          <p className={t.empty}>No teacher is marked as a revenue partner yet, so there are no earnings to show.</p>
        ) : noCohort ? (
          <p className={t.empty}>No live classes are assigned to you yet, so there is no cohort revenue to show. Earnings appear once the course team assigns your classes.</p>
        ) : (
          <TeacherEarningsView
            agreedPercent={earnings.percent}
            customShare={host.customShare}
            periodLabel={period.label}
            received={received}
            refunds={refunds}
            advances={earnings.advances}
            methods={earnings.methods.map(item => ({ ...item, label: sirahMethodLabel(item.method) }))}
            feeMonth={earnings.feeMonth ? {
              monthName: earnings.feeMonth.monthName,
              rangeLabel: `${pktDay(earnings.feeMonth.start)} to ${pktDay(new Date(earnings.feeMonth.end.getTime() - 1))}`,
              currencies: earnings.feeMonth.currencies.map(item => ({ ...item, methods: item.methods.map(row => ({ ...row, label: sirahMethodLabel(row.method) })) })),
            } : null}
            defaultRates={DEFAULT_GBP_RATES}
            ratesNote="Starting rates are editable approximations (PKR follows the site's pricing rate); replace them with today's rates for a closer figure."
          />
        )}

        <section className={t.section} aria-labelledby="advances">
          <div className={t.sectionHead}>
            <h2 id="advances" className={t.sectionTitle}>Advances</h2>
            <span className={t.sectionMeta}>All time · deducted from your share</span>
          </div>
          {earnings.history.length ? (
            <ul className={t.rows}>
              {earnings.history.map(entry => (
                <li key={entry.id} className={t.row}>
                  <span className={`${t.chip} ${entry.amountMinor > 0 ? t.chipLive : t.chipDone}`}>{entry.amountMinor > 0 ? "Advance" : "Reduced"}</span>
                  <span className={t.rowMain}>
                    <span className={t.rowTitle}>{entry.reason}</span>
                    <span className={t.rowMeta}>
                      <span>{date.format(entry.occurredOn)}</span>
                      <span>Recorded by {entry.createdBy}, {stamp.format(entry.createdAt)}</span>
                    </span>
                  </span>
                  <span className={t.rowActions}>
                    <strong className={entry.amountMinor > 0 ? t.negative : ""}>{entry.amountMinor > 0 ? `− ${money(entry.amountMinor, entry.currency)}` : `+ ${money(-entry.amountMinor, entry.currency)}`}</strong>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={t.empty}>No advances recorded.</p>
          )}
        </section>

        <section className={t.section} aria-labelledby="notes">
          <h2 id="notes" className={c.srOnly}>Notes</h2>
          <div className={t.grid}>
            <p className={t.note}>
              Net after advance is your share for the period shown, less every advance still outstanding. When an advance is recovered, the course team records a reduction and it appears above.
            </p>
            {earnings.inReview.some(item => item.amountMinor) ? (
              <p className={t.note}>
                Not yet counted, awaiting finance review: {earnings.inReview.filter(item => item.amountMinor).map(item => money(item.amountMinor, item.currency)).join(", ")}.
              </p>
            ) : null}
            {earnings.undatedRefunds ? (
              <p className={t.note}>
                {earnings.undatedRefunds} {earnings.undatedRefunds === 1 ? "refund has" : "refunds have"} no recorded date, so {earnings.undatedRefunds === 1 ? "it is" : "they are"} only included under All time.
              </p>
            ) : null}
            {access.viewer === "SUPER_ADMIN" ? (
              <p className={t.small}>
                You are viewing as {access.viewerLabel}. A teacher sees only their own cohorts here. Mark revenue partners on <Link href="/admin/sirah/classroom/live#revenue-partners">Live classes</Link>, where you also set each teacher&apos;s share and record advances.
              </p>
            ) : null}
          </div>
        </section>
    </div>
    </ShellPage>
  );
}
