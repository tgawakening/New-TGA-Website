import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { SIRAH_TITLE } from "@/lib/sirah/catalog";
import { previousMonth, reportPeriod } from "@/lib/sirah/course-revenue-period";
import { loadShell, ShellPage, TEACHER_FIRST } from "@/components/app/shell-page";
import { ComingSoon } from "@/components/app/coming-soon";
import { teacherEarningsAccess, teacherEarningsCohorts, teacherEarningsOpen } from "@/services/teacher-earnings.service";
import { financeMonthView, financePeriod } from "@/services/finance.service";
import { FinanceGlancePanel } from "@/components/sirah/finance-glance";
import c from "@/components/indigo/classroom/classroom.module.css";
import t from "@/components/indigo/classroom/teaching.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `My earnings | ${SIRAH_TITLE}`,
  robots: { index: false, follow: false },
};

/* Teacher earnings: the admin Finance page's "At a glance" for one month, read
 * from the same computation (services/finance.service.ts financeMonthView) and
 * drawn by the same component, so every figure matches Finance and any refund,
 * expense or payment recorded there shows here on the next load. Full course
 * figures: no share is applied and no advance is deducted. Read-only.
 * Server-side gate, checked on every request before anything is read: the
 * Super Admin, or a signed-in teacher whose active Zoom host is marked as a
 * revenue partner and has a cohort assigned. Everyone else gets sign-in or a
 * 404. Only the at-a-glance totals reach the page: never student names,
 * accounts or the individual finance records. */

/** The last twelve finance months, from the current billing month (financePeriod). */
function monthOptions(current: string, now: Date) {
  const months: { key: string; label: string }[] = [];
  let month = current;
  for (let i = 0; i < 12; i++) {
    months.push({ key: month, label: reportPeriod(month, now).label });
    month = previousMonth(month);
  }
  return months;
}

export default async function TeacherEarningsPage({ searchParams }: { searchParams?: Promise<{ period?: string }> } = {}) {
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
  // The current month unless another month is chosen. Finance is monthly: there is no All time.
  const period = await financePeriod(query.period, now);
  // A teacher's access.hosts holds only their own partner host(s); the Super Admin's holds every partner.
  const cohorts = await teacherEarningsCohorts(access.hosts.map(host => host.id));
  const view = cohorts.length ? await financeMonthView(period.key, now) : null;
  const months = monthOptions(period.current, now);

  return (
    <ShellPage activeId="earnings" shell={await loadShell(TEACHER_FIRST)}>
    <div className={c.page} data-stagger>
        <section className={t.hero} aria-labelledby="earnings-title">
          <div>
            <p className={t.eyebrow}>Teaching · Earnings</p>
            <h1 id="earnings-title" className={t.title}>My earnings</h1>
            <p className={t.lede}>
              What the course collected in the month, less refunds and expenses, and what is still to come.
            </p>
          </div>
          <form method="get" className={t.periodForm}>
            <label className={t.field}>
              Month
              <select name="period" defaultValue={period.key}>
                {months.map(month => <option key={month.key} value={month.key}>{month.label}{month.key === period.current ? " (this month)" : ""}</option>)}
                {!months.some(month => month.key === period.key) ? <option value={period.key}>{period.label}</option> : null}
              </select>
            </label>
            <button type="submit" className={t.btnGhost}>Show</button>
          </form>
        </section>

        {!access.hosts.length ? (
          <p className={t.empty}>No teacher is marked as a revenue partner yet, so there are no earnings to show.</p>
        ) : !view ? (
          <p className={t.empty}>No course cohort is assigned to you yet, so there is no revenue to show. Earnings appear once the course team assigns your cohort.</p>
        ) : (
          <section className={t.section} aria-labelledby="glance">
            <div className={t.sectionHead}>
              <h2 id="glance" className={t.sectionTitle}>{view.period.label} in GBP</h2>
              <span className={`${t.chip} ${t.chipLive}`}>Approximate</span>
            </div>
            <div className={t.glance}>
              <FinanceGlancePanel glance={view.glance} netNote="What's left after refunds and expenses." classes={{
                headline: t.card, pair: t.glancePair, small: t.card, big: t.glanceBig, mid: t.glanceMid,
                note: t.glanceNote, lines: t.glanceLines, net: t.glanceNet, negative: t.negative, advanceNote: t.note,
              }} />
              {view.unconverted.length ? <p className={t.note}>No exchange rate for {view.unconverted.join(", ")}: those amounts are left out of these figures.</p> : null}
            </div>
          </section>
        )}
    </div>
    </ShellPage>
  );
}
