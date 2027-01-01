import { FINANCE_ADVANCE_NOTE, formatGbp, type FinanceStatement, type FinanceStatementComparison } from "@/lib/sirah/finance";
import styles from "./course-revenue.module.css";
import f from "./finance.module.css";

const signed = (pence: number) => (pence > 0 ? `+${formatGbp(pence)}` : formatGbp(pence));
const tone = (pence: number) => (pence < 0 ? f.negative : "");
const students = (count: number) => `${count} ${count === 1 ? "student" : "students"}`;
/** "£20.00 higher than", "the same as". */
const against = (pence: number) => (pence ? `${formatGbp(Math.abs(pence))} ${pence > 0 ? "higher than" : "lower than"}` : "the same as");

/**
 * The monthly statement next to the month before: the same lines in the same
 * order every month (financeStatement, compareStatements), then the Gross
 * change in plain words. Costs are shown as minus figures, so a minus
 * difference always means less money for TGA.
 */
export function FinanceStatementTable({ statement, previous, label, previousLabel, comparison, open, unconverted, advanceHeldGbp }: {
  statement: FinanceStatement;
  previous: FinanceStatement;
  label: string;
  previousLabel: string;
  comparison: FinanceStatementComparison;
  /** The month has not ended yet. */
  open: boolean;
  unconverted: string[];
  advanceHeldGbp: number;
}) {
  const { lines, grossChange: change } = comparison;
  const partners = [...new Set([...statement.partners, ...previous.partners])];
  const partnerLabel = `Partner share${partners.length ? ` (${partners.join(" and ")})` : ""}`;
  const count = (key: "collected" | "pending" | "comingLater") => `${students(statement[key].students)}; ${previous[key].students} in ${previous.monthName}`;
  const rows: { key: keyof typeof lines; label: string; note?: string; kind?: "part" | "total" }[] = [
    { key: "gross", label: "Gross", note: "Collected + pending + coming later", kind: "total" },
    { key: "collected", label: "Our students: collected", note: count("collected"), kind: "part" },
    { key: "pending", label: "Our students: pending", note: count("pending"), kind: "part" },
    { key: "comingLater", label: "Our students: coming later", note: count("comingLater"), kind: "part" },
    { key: "partner", label: partnerLabel, note: `${formatGbp(statement.partnerRemittedGbp)} remitted, ${formatGbp(statement.partnerDueGbp)} still due`, kind: "part" },
    { key: "refunds", label: "− Refunds" },
    { key: "operating", label: "− Operating expenses", note: "Software, payment fees, other running costs" },
    { key: "netBeforeTeacher", label: "= Net before teacher", kind: "total" },
    { key: "teacherPay", label: "− Teacher pay" },
    { key: "tgaNet", label: "= TGA net", kind: "total" },
  ];
  const noPay = [statement, previous].filter(month => !month.teacherPayGbp).map(month => month.monthName);
  return <section id="finance-statement" className={`ga-admin-workspace-card ${styles.mainCard}`} aria-labelledby="finance-statement-heading">
    <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>{label} next to {previousLabel}</p><h3 id="finance-statement-heading">Monthly statement</h3><p>A minus in the Difference column means less money for TGA than the month before.</p></div><span className={styles.sectionBadge}>GBP, approximate</span></div>
    <div className={styles.tableWrap}><table className={`${styles.table} ${f.statement}`}>
      <thead><tr><th scope="col">Line</th><th scope="col">{label}</th><th scope="col">{previousLabel}</th><th scope="col">Difference</th></tr></thead>
      <tbody>{rows.map(row => {
        const line = lines[row.key];
        return <tr key={row.key} className={row.kind ? f[row.kind] : undefined}>
          <th scope="row">{row.label}{row.note ? <small>{row.note}</small> : null}</th>
          <td className={tone(line.current)}>{formatGbp(line.current)}</td>
          <td className={tone(line.previous)}>{formatGbp(line.previous)}</td>
          <td className={tone(line.difference)}>{signed(line.difference)}</td>
        </tr>;
      })}</tbody>
    </table></div>

    <div className={f.explain}>
      <h4>Where the Gross difference came from</h4>
      <p>{statement.monthName}&apos;s Gross is {against(lines.gross.difference)} {previous.monthName}&apos;s.</p>
      <dl className={f.kv}>
        <dt className={f.strong}>{partnerLabel}</dt><dd className={f.strong}>{signed(change.partnerGbp)}</dd>
        <dt className={f.strong}>Our own students</dt><dd className={f.strong}>{signed(change.ownGbp)}</dd>
        <dt className={f.indent}>New or paying again in {statement.monthName} ({students(change.joined.students)})</dt><dd className={f.indent}>{signed(change.joined.gbpPence)}</dd>
        <dt className={f.indent}>Left, or no fee counted in {statement.monthName} ({students(change.left.students)})</dt><dd className={f.indent}>{signed(change.left.gbpPence ? -change.left.gbpPence : 0)}</dd>
        {change.feeChangeGbp ? <><dt className={f.indent}>Changed fees and rounding, students in both months</dt><dd className={f.indent}>{signed(change.feeChangeGbp)}</dd></> : null}
        <dt className={f.strong}>Gross difference</dt><dd className={f.strong}>{signed(lines.gross.difference)}</dd>
      </dl>
      <p>A student whose receipt is still waiting for approval has no fee counted yet, so they can appear under &ldquo;Left, or no fee counted&rdquo;.</p>
    </div>

    {open ? <p className={styles.tableFootnote}>{label} has not ended: pending and coming later are not received yet, and refunds and costs can still be added.</p> : null}
    {noPay.length ? <p className={styles.tableFootnote}>No teacher pay is recorded for {noPay.join(" or ")}. If it was recorded as an operating expense, change its category under Expenses and teacher pay.</p> : null}
    {unconverted.length ? <p className={`${styles.tableFootnote} ${f.negative}`}>No rate for {unconverted.join(", ")}: those amounts are left out of these figures.</p> : null}
    <p className={styles.tableFootnote}>Not in Gross: annual fees paid ahead, earned over the year ({formatGbp(advanceHeldGbp)} still held at the end of {statement.monthName}).</p>
    <p className={styles.tableFootnote}>{FINANCE_ADVANCE_NOTE}</p>
  </section>;
}
