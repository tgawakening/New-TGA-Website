"use client";

import { useEffect, useMemo, useState } from "react";
import { formatSirahMoney } from "@/lib/sirah/catalog";
import type { MoneyGroup } from "@/lib/sirah/course-revenue";
import { parseSharePercent, teacherEarnings } from "@/lib/lms/teacher-earnings";
import { estimateMoney, formatEstimate, validRate, type Rates } from "@/components/sirah/course-revenue-calculation";
import t from "./teaching.module.css";

/* Teacher earnings figures with two what-if tools that run in the browser on
 * figures the server already scoped to this teacher's own cohorts: a share
 * percentage (presets and a custom value) and an approximate combined total
 * in GBP from rates the teacher enters. Neither changes anything stored: the
 * agreed share and advances are set by the course team. */

export type EarningsMethodRow = { currency: string; method: string; label: string; amountMinor: number };
export type EarningsFeeMonth = {
  monthName: string;
  rangeLabel: string;
  currencies: {
    currency: string;
    paidStudents: number;
    collectedMinor: number;
    refundedMinor: number;
    pendingStudents: number;
    outstandingMinor: number;
    methods: { method: string; label: string; paidStudents: number; collectedMinor: number; refundedMinor: number; pendingStudents: number; outstandingMinor: number }[];
  }[];
};

const PRESETS = [50, 60, 70, 80, 100];
const TARGET = "GBP";
const RATES_KEY = "tga-teacher-earnings-gbp-rates-v1";

const money = (minor: number, currency: string) => {
  try { return formatSirahMoney(minor, currency); } catch { return `${currency} ${minor}`; }
};
const signed = (minor: number, currency: string) => (minor < 0 ? `− ${money(-minor, currency)}` : money(minor, currency));
const count = (value: number) => value.toLocaleString("en-GB");
const gbp = (value: number) => `${value < 0 ? "− " : ""}~ £${formatEstimate(Math.abs(value))}`;
const pctLabel = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/, "")}%`;

export function TeacherEarningsView({
  agreedPercent,
  customShare,
  periodLabel,
  received,
  refunds,
  advances,
  methods,
  feeMonth,
  defaultRates,
  ratesNote,
}: {
  agreedPercent: number;
  customShare: boolean;
  periodLabel: string;
  received: MoneyGroup[];
  refunds: MoneyGroup[];
  /** Outstanding advances per currency (all time). */
  advances: MoneyGroup[];
  methods: EarningsMethodRow[];
  /** Present only when the period shown is the current month. */
  feeMonth: EarningsFeeMonth | null;
  /** 1 unit of each currency in GBP, as editable starting values. */
  defaultRates: Rates;
  ratesNote: string;
}) {
  const [percent, setPercent] = useState(agreedPercent);
  const [custom, setCustom] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [rates, setRates] = useState<Rates>(defaultRates);

  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(RATES_KEY) ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const saved: Rates = {};
        for (const [code, value] of Object.entries(parsed)) if (/^[A-Z]{3}$/.test(code) && typeof value === "string") saved[code] = value;
        // Restore the teacher's own saved rates after hydration.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (Object.keys(saved).length) setRates((current) => ({ ...current, ...saved }));
      }
    } catch { /* Storage can be unavailable in private browsing. */ }
  }, []);

  const rows = useMemo(() => teacherEarnings(received, refunds, percent, advances), [received, refunds, percent, advances]);
  const currencies = rows.map((row) => row.currency);
  const foreign = [...new Set([...currencies, ...(feeMonth?.currencies.map((item) => item.currency) ?? [])])].filter((code) => code !== TARGET);

  const net = rows.map((row) => ({ currency: row.currency, amountMinor: row.netMinor }));
  const share = rows.map((row) => ({ currency: row.currency, amountMinor: row.shareMinor }));
  const combinedNet = estimateMoney(net, TARGET, rates);
  const combinedShare = estimateMoney(share, TARGET, rates);
  const combinedAdvance = estimateMoney(advances, TARGET, rates);
  const missing = [...new Set([...combinedNet.missing, ...combinedShare.missing, ...combinedAdvance.missing])];
  const hasAdvance = advances.some((item) => item.amountMinor !== 0);
  const noMoney = !rows.some((row) => row.receivedMinor || row.refundedMinor);

  function choosePreset(value: number) {
    setPercent(value);
    setCustom("");
    setCustomError(null);
  }
  function applyCustom(value: string) {
    setCustom(value);
    if (!value.trim()) { setCustomError(null); return; }
    const parsed = parseSharePercent(value);
    if (!parsed.ok || parsed.value === null) { setCustomError(parsed.ok ? null : parsed.error); return; }
    setCustomError(null);
    setPercent(Number(parsed.value));
  }
  function changeRate(code: string, value: string) {
    const next = { ...rates, [code]: value };
    setRates(next);
    try { localStorage.setItem(RATES_KEY, JSON.stringify(next)); } catch { /* Works without storage. */ }
  }
  function resetRates() {
    setRates(defaultRates);
    try { localStorage.removeItem(RATES_KEY); } catch { /* Works without storage. */ }
  }

  const presets = [...new Set([...PRESETS, agreedPercent])].sort((a, b) => a - b);
  const label = `${pctLabel(percent)} of revenue`;

  return (
    <>
      <section className={t.section} aria-labelledby="share-control">
        <div className={t.sectionHead}>
          <h2 id="share-control" className={t.sectionTitle}>Your share</h2>
          <span className={t.sectionMeta}>
            Agreed share: {pctLabel(agreedPercent)}{customShare ? "" : " (course default)"}
          </span>
        </div>
        <div className={t.card}>
          <div className={t.presets} role="group" aria-label="Share presets">
            {presets.map((value) => (
              <button
                key={value}
                type="button"
                className={`${t.preset} ${percent === value && !custom ? t.presetOn : ""}`}
                aria-pressed={percent === value && !custom}
                onClick={() => choosePreset(value)}
              >
                {pctLabel(value)}{value === agreedPercent ? " · agreed" : ""}
              </button>
            ))}
            <label className={`${t.field} ${t.customField}`}>
              Custom %
              <input
                type="text"
                inputMode="decimal"
                placeholder="e.g. 65"
                value={custom}
                onChange={(event) => applyCustom(event.target.value)}
                aria-invalid={Boolean(customError)}
                aria-describedby="custom-hint"
              />
            </label>
          </div>
          <p id="custom-hint" className={customError ? t.negative : t.hint} aria-live="polite">
            {customError ?? `Showing ${label}. This only changes what you see here, not your agreed share.`}
          </p>
        </div>
      </section>

      <section className={t.section} aria-labelledby="combined">
        <div className={t.sectionHead}>
          <h2 id="combined" className={t.sectionTitle}>{periodLabel} in GBP</h2>
          <span className={`${t.chip} ${t.chipLive}`}>Approximate</span>
        </div>
        <div className={t.figures}>
          <article className={t.card} aria-labelledby="combined-total">
            <div className={t.cardHead}>
              <h3 id="combined-total" className={t.currency}>All currencies, approximately in GBP</h3>
            </div>
            {/* A month with no receipts still shows the card, at £0.00. */}
            <dl className={t.lines}>
              <div className={t.line}><dt>Revenue after refunds</dt><dd>{noMoney || combinedNet.included ? gbp(combinedNet.total) : "—"}</dd></div>
              <div className={t.line}><dt>{label}</dt><dd>{noMoney || combinedShare.included ? gbp(combinedShare.total) : "—"}</dd></div>
              <div className={t.line}><dt>Outstanding advance</dt><dd className={hasAdvance ? t.negative : ""}>{hasAdvance ? (combinedAdvance.included ? `− ${gbp(combinedAdvance.total)}` : "—") : "£0.00"}</dd></div>
              <div className={`${t.line} ${t.total}`}>
                <dt>Net after advance</dt>
                <dd className={combinedShare.total - combinedAdvance.total < 0 ? t.negative : ""}>
                  {noMoney || combinedShare.included || combinedAdvance.included ? gbp(combinedShare.total - combinedAdvance.total) : "—"}
                </dd>
              </div>
            </dl>
            {noMoney ? <p className={t.empty}>No money received in this period yet.</p> : null}
            {missing.length ? <p className={t.negative}>Enter a rate for {missing.join(", ")} to include it; those amounts are left out above.</p> : null}
          </article>

          <article className={t.card} aria-labelledby="rates-title">
            <div className={t.cardHead}>
              <h3 id="rates-title" className={t.currency}>Exchange rates</h3>
              <button type="button" className={t.linkButton} onClick={resetRates}>Reset</button>
            </div>
            {foreign.length ? (
              <div className={t.rates}>
                {foreign.map((code) => {
                  const invalid = Boolean(rates[code]) && validRate(rates[code]) === null;
                  return (
                    <label key={code} className={t.field}>
                      1 {code} in GBP
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="Enter rate"
                        value={rates[code] ?? ""}
                        onChange={(event) => changeRate(code, event.target.value)}
                        aria-invalid={invalid}
                      />
                      {invalid ? <span className={t.negative}>Enter a number greater than zero.</span> : null}
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className={t.hint}>Everything in this period is already in GBP.</p>
            )}
            <p className={t.hint}>{ratesNote} Your edits are saved in this browser only. The figures per currency below are exact; this total is an estimate.</p>
          </article>
        </div>
      </section>

      <section className={t.section} aria-labelledby="by-currency">
        <div className={t.sectionHead}>
          <h2 id="by-currency" className={t.sectionTitle}>{periodLabel} by currency</h2>
          <span className={t.sectionMeta}>Received by date, Pakistan time · never converted</span>
        </div>
        {rows.length ? (
          <div className={t.figures}>
            {rows.map((row) => {
              const byMethod = methods.filter((item) => item.currency === row.currency);
              return (
                <article key={row.currency} className={t.card} aria-labelledby={`cur-${row.currency}`}>
                  <div className={t.cardHead}>
                    <h3 id={`cur-${row.currency}`} className={t.currency}>{row.currency}</h3>
                    <span className={t.chip}>{label}</span>
                  </div>
                  <dl className={t.lines}>
                    {byMethod.map((item) => (
                      <div key={item.method} className={`${t.line} ${t.subline}`}><dt>{item.label}</dt><dd>{money(item.amountMinor, row.currency)}</dd></div>
                    ))}
                    <div className={t.line}><dt>Received</dt><dd>{money(row.receivedMinor, row.currency)}</dd></div>
                    <div className={t.line}><dt>Refunds</dt><dd className={row.refundedMinor ? t.negative : ""}>{row.refundedMinor ? `− ${money(row.refundedMinor, row.currency)}` : money(0, row.currency)}</dd></div>
                    <div className={t.line}><dt>Revenue after refunds</dt><dd>{money(row.netMinor, row.currency)}</dd></div>
                    <div className={t.line}><dt>{label}</dt><dd className={row.shareMinor < 0 ? t.negative : ""}>{signed(row.shareMinor, row.currency)}</dd></div>
                    <div className={t.line}><dt>Outstanding advance</dt><dd className={row.advanceMinor > 0 ? t.negative : ""}>{row.advanceMinor > 0 ? `− ${money(row.advanceMinor, row.currency)}` : money(0, row.currency)}</dd></div>
                    <div className={`${t.line} ${t.total}`}><dt>Net after advance</dt><dd className={row.payableMinor < 0 ? t.negative : ""}>{signed(row.payableMinor, row.currency)}</dd></div>
                  </dl>
                </article>
              );
            })}
          </div>
        ) : (
          <p className={t.empty}>No money received in this period yet.</p>
        )}
      </section>

      {feeMonth ? (
        <section className={t.section} aria-labelledby="fee-month">
          <div className={t.sectionHead}>
            <h2 id="fee-month" className={t.sectionTitle}>{feeMonth.monthName} billing month</h2>
            <span className={t.sectionMeta}>{feeMonth.rangeLabel}, Pakistan time</span>
          </div>
          <p className={t.hint}>
            Monthly fees in your cohorts counted by the month the fee is for. Paid and Pending are numbers of students;
            Collected is after this month&apos;s refunds; Outstanding is still owed and is not part of your share until it is received.
          </p>
          {feeMonth.currencies.length ? (
            <div className={t.figures}>
              {feeMonth.currencies.map((item) => (
                <article key={item.currency} className={t.card} aria-labelledby={`fee-${item.currency}`}>
                  <div className={t.cardHead}>
                    <h3 id={`fee-${item.currency}`} className={t.currency}>{item.currency}</h3>
                    <span className={t.chip}>{money(item.collectedMinor, item.currency)} collected</span>
                  </div>
                  <div className={t.tableWrap}>
                    <table className={t.table}>
                      <caption className={t.srOnly}>{item.currency} {feeMonth.monthName} fees by method</caption>
                      <thead>
                        <tr>
                          <th scope="col">Method</th>
                          <th scope="col" className={t.num}>Paid</th>
                          <th scope="col" className={t.num}>Collected</th>
                          <th scope="col" className={t.num}>Pending</th>
                          <th scope="col" className={t.num}>Outstanding</th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.methods.map((row) => (
                          <tr key={row.method}>
                            <th scope="row">{row.label}</th>
                            <td className={t.num}>{count(row.paidStudents)}</td>
                            <td className={t.num}>{money(row.collectedMinor, item.currency)}</td>
                            <td className={t.num}>{count(row.pendingStudents)}</td>
                            <td className={t.num}>{money(row.outstandingMinor, item.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th scope="row">Total</th>
                          <td className={t.num}>{count(item.paidStudents)}</td>
                          <td className={t.num}>{money(item.collectedMinor, item.currency)}</td>
                          <td className={t.num}>{count(item.pendingStudents)}</td>
                          <td className={t.num}>{money(item.outstandingMinor, item.currency)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className={t.empty}>No paying students in your cohorts this billing month.</p>
          )}
        </section>
      ) : null}
    </>
  );
}
