import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionIdentity } from "@/lib/auth/session";
import { SIRAH_TITLE, formatSirahMoney } from "@/lib/sirah/catalog";
import { previousMonth, reportPeriod } from "@/lib/sirah/course-revenue-period";
import { formatGbp } from "@/lib/sirah/finance";
import { loadShell, ShellPage, TEACHER_FIRST } from "@/components/app/shell-page";
import { ComingSoon } from "@/components/app/coming-soon";
import { teacherEarningsAccess, teacherEarningsCohorts, teacherEarningsOpen } from "@/services/teacher-earnings.service";
import { teacherAdvanceHistory } from "@/services/teacher-advances.service";
import { financePeriod, teacherOwnShare } from "@/services/finance.service";
import c from "@/components/indigo/classroom/classroom.module.css";
import t from "@/components/indigo/classroom/teaching.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `My earnings | ${SIRAH_TITLE}`,
  robots: { index: false, follow: false },
};

/* Teacher earnings: the teacher's own share of a month, read from the SAME
 * engine as the admin Finance page and nothing else (services/finance.service.ts
 * teacherOwnShare → financeTeacherSplit: the month's recognised revenue in GBP
 * less its refunds and expenses, at their agreed share), with their
 * outstanding advance recovered from it. There is no separate teacher
 * calculation, so any Finance correction reaches this page as well.
 * Server-side gate, checked on every request before anything is read: the
 * Super Admin, or a signed-in teacher whose active Zoom host is marked as a
 * revenue partner and has a cohort assigned. Everyone else gets sign-in or a
 * 404. A teacher can only ever load their own host (the ?host= parameter is
 * matched against their own hosts). Only the teacher's own share and advance
 * reach the page: never revenue totals, accounts, partner money, refunds,
 * expenses or the other share. */

const money = (minor: number, currency: string) => {
  try { return formatSirahMoney(minor, currency); } catch { return `${currency} ${minor}`; }
};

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
  // The current month unless another month is chosen. Finance is monthly: there is no All time.
  const period = await financePeriod(query.period, now);
  // A teacher's access.hosts holds only their own partner host(s); the Super Admin's holds every partner.
  const host = access.hosts.find(item => item.id === query.host) ?? access.hosts[0] ?? null;
  const cohorts = host ? await teacherEarningsCohorts([host.id]) : [];
  const [own, history] = await Promise.all([
    host && cohorts.length ? teacherOwnShare(period.key, host, now) : Promise.resolve(null),
    host ? teacherAdvanceHistory([host.id]) : Promise.resolve([]),
  ]);
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Karachi" });
  const months = monthOptions(period.current, now);
  const asAdmin = Boolean(host) && access.viewer === "SUPER_ADMIN";

  return (
    <ShellPage activeId="earnings" shell={await loadShell(TEACHER_FIRST)}>
    <div className={c.page} data-stagger>
        <section className={t.hero} aria-labelledby="earnings-title">
          <div>
            <p className={t.eyebrow}>Teaching · Earnings</p>
            <h1 id="earnings-title" className={t.title}>My earnings</h1>
            <p className={t.lede}>
              {asAdmin ? `${host!.email}'s` : "Your"} share of what the course earned in the month, less any outstanding advance.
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
                {!months.some(month => month.key === period.key) ? <option value={period.key}>{period.label}</option> : null}
              </select>
            </label>
            <button type="submit" className={t.btnGhost}>Show</button>
          </form>
        </section>

        {!host ? (
          <p className={t.empty}>No teacher is marked as a revenue partner yet, so there are no earnings to show.</p>
        ) : !own ? (
          <p className={t.empty}>No course cohort is assigned to you yet, so there is no revenue to show. Earnings appear once the course team assigns your cohort.</p>
        ) : (
          <section className={t.section} aria-labelledby="share">
            <div className={t.sectionHead}>
              <h2 id="share" className={t.sectionTitle}>{own.period.label} in GBP</h2>
              <span className={`${t.chip} ${t.chipLive}`}>Approximate</span>
            </div>
            <div className={t.figures}>
              <article className={t.card} aria-labelledby="share-total">
                <div className={t.cardHead}>
                  <h3 id="share-total" className={t.currency}>Payable for {own.period.label}</h3>
                </div>
                <p className={t.payableBig}>{formatGbp(own.payableGbp)}</p>
                <p className={t.payableNote}>{asAdmin ? "Their" : "Your"} share of the month, less any advance recovered from it.</p>
                <dl className={t.lines}>
                  <div className={t.line}><dt>{asAdmin ? "Their" : "Your"} share ({own.percent}%)</dt><dd>{formatGbp(own.shareGbp)}</dd></div>
                  <div className={t.line}><dt>− Advance recovered</dt><dd className={own.advanceAppliedGbp ? t.negative : ""}>{own.advanceAppliedGbp ? `− ${formatGbp(own.advanceAppliedGbp)}` : formatGbp(0)}</dd></div>
                  <div className={`${t.line} ${t.total}`}><dt>= Payable</dt><dd>{formatGbp(own.payableGbp)}</dd></div>
                  {own.advanceRemainingGbp ? <div className={t.line}><dt>Advance still outstanding</dt><dd className={t.negative}>{formatGbp(own.advanceRemainingGbp)}</dd></div> : null}
                </dl>
              </article>
              <article className={t.card} aria-labelledby="to-date">
                <div className={t.cardHead}>
                  <h3 id="to-date" className={t.currency}>To date</h3>
                </div>
                <dl className={t.lines}>
                  <div className={`${t.line} ${t.total}`}><dt>Total earned to date</dt><dd>{formatGbp(own.toDate.earnedGbp)}</dd></div>
                  {own.toDate.advanceGivenGbp ? <>
                    <div className={t.line}><dt>Advance given</dt><dd>{formatGbp(own.toDate.advanceGivenGbp)}</dd></div>
                    <div className={t.line}><dt>Recovered so far</dt><dd>{formatGbp(own.toDate.advanceRecoveredGbp)}</dd></div>
                    <div className={t.line}><dt>Still to recover</dt><dd className={own.toDate.advanceRemainingGbp ? t.negative : ""}>{formatGbp(own.toDate.advanceRemainingGbp)}</dd></div>
                  </> : <div className={t.line}><dt>Advance</dt><dd>None</dd></div>}
                </dl>
                {own.toDate.advanceGivenGbp ? (
                  <progress className={t.progress} max={own.toDate.advanceGivenGbp} value={Math.min(own.toDate.advanceRecoveredGbp, own.toDate.advanceGivenGbp)} aria-label="Advance recovered">
                    {Math.round((Math.min(own.toDate.advanceRecoveredGbp, own.toDate.advanceGivenGbp) / own.toDate.advanceGivenGbp) * 100)}%
                  </progress>
                ) : null}
              </article>
            </div>
          </section>
        )}

        <section className={t.section} aria-labelledby="advances">
          <div className={t.sectionHead}>
            <h2 id="advances" className={t.sectionTitle}>Advances</h2>
            <span className={t.sectionMeta}>All time · deducted from your share</span>
          </div>
          {history.length ? (
            <ul className={t.rows}>
              {history.map(entry => (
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
              Figures are in GBP at the course&apos;s agreed exchange rates, so they are approximate. An advance is recovered from your share month by month, starting with the month it was given, until it is fully recovered. To date runs to the current month.
            </p>
            {access.viewer === "SUPER_ADMIN" ? (
              <p className={t.small}>
                You are viewing as {access.viewerLabel}. A teacher sees only their own share and advance here. The full split is on <Link href="/admin/sirah/finance#finance-split">Finance</Link>; set each teacher&apos;s share and record advances on <Link href="/admin/sirah/classroom/live#revenue-partners">Live classes</Link>.
              </p>
            ) : null}
          </div>
        </section>
    </div>
    </ShellPage>
  );
}
