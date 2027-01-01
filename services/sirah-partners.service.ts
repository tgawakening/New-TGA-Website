import "server-only";
import { prisma } from "@/lib/prisma";
import { SIRAH_SLUG, minorToDecimal } from "@/lib/sirah/catalog";
import { INCLUDED_ORDERS } from "@/lib/sirah/admin-records";
import { FULL_SCHOLARSHIP_ORDERS } from "@/lib/sirah/scholarship-application";
import { SIRAH_PARTNERS, partnerLabel } from "@/lib/sirah/partners";
import { sirahMethodLabel, sumSirahFeeMonth, type SirahFeeMonthCurrency } from "@/lib/sirah/payment-totals";
import { currentSirahBillingMonth } from "./sirah-cohort.service";
import { sirahActiveStudents, sirahBillingMonthSets } from "./sirah-group.service";
import { sirahOwedMonths, sirahPlanPaidIds, sirahPlanPaidTo } from "./sirah-paid-through.service";
import { sirahBillingMonthKey, sirahFeeMonthRows } from "./sirah-fee-month.service";
import { sirahCsvCell } from "./sirah-admin.service";

/**
 * READ-ONLY reporting on referral-partner (collaborator) students: orders
 * whose partnerCode names the partner. Their status uses exactly the Overview
 * definitions (sirahOverviewCounts with the partner's code), so a partner's
 * "<month> paid" and "<month> pending" mean what the main cards mean for
 * direct students. Revenue reuses the fee-month rows and the partner split
 * helpers unchanged.
 */

/** A partner student's standing in the billing month. */
export type SirahPartnerMonthStatus = "Paid" | "Pending" | "Scholarship" | "Not active";

export type SirahPartnerStudent = {
  id: string;
  reference: string;
  name: string;
  email: string;
  phone: string;
  country: string;
  plan: string;
  currency: string;
  /** The agreed monthly fee (order.amountMinor), the fee revenue books. */
  feeMinor: number;
  status: SirahPartnerMonthStatus;
  /** Paid: collected this month (after refunds). Pending: outstanding fee.
   * null when the month books no fee for them (a scholarship, an inactive
   * record, or a payer whose fee this month is not booked, e.g. annual). */
  amountMinor: number | null;
  method: string;
};

export type SirahPartnerReport = {
  code: string;
  name: string;
  /** TGA's share, 0 to 100; null when the code has no config entry. */
  tgaSharePercent: number | null;
  monthName: string;
  start: Date;
  end: Date;
  students: SirahPartnerStudent[];
  totals: { students: number; active: number; paid: number; pending: number; scholarships: number };
  /** Fee-month revenue for this partner's students, by currency. */
  revenue: SirahFeeMonthCurrency[];
};

/** Partner codes to report: every configured partner, then any code found on
 * an order with no config entry (shown, never hidden). */
export async function sirahPartnerCodes() {
  const tagged = await prisma.sirahOrder.findMany({
    where: { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS, partnerCode: { not: null } },
    select: { partnerCode: true },
  });
  const seen = new Set(tagged.map((order) => order.partnerCode).filter((code): code is string => !!code));
  const configured = SIRAH_PARTNERS.map((partner) => partner.code);
  return [...configured, ...[...seen].filter((code) => !configured.includes(code)).sort()];
}

/** One partner's roster, month status and revenue split. */
export async function sirahPartnerReport(code: string, now = new Date()): Promise<SirahPartnerReport> {
  const window = await currentSirahBillingMonth(now);
  const source = { partnerCode: code };
  const active = { ...sirahActiveStudents, ...source };
  const owedIds = [...(await sirahOwedMonths({ course: { slug: SIRAH_SLUG }, ...source }, window.start, now)).keys()];
  const planPaidIds = sirahPlanPaidIds(await sirahPlanPaidTo({ course: { slug: SIRAH_SLUG }, ...source }, window.start, now), window.start);
  const ids = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));
  const [orders, activeRows, scholarshipRows, pendingRows, feeMonth] = await Promise.all([
    prisma.sirahOrder.findMany({
      where: { course: { slug: SIRAH_SLUG }, ...INCLUDED_ORDERS, ...source },
      select: {
        id: true, reference: true, phoneE164: true, countryName: true, plan: true,
        currency: true, amountMinor: true, method: true,
        user: { select: { fullName: true, email: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.sirahOrder.findMany({ where: active, select: { id: true } }),
    prisma.sirahOrder.findMany({ where: { ...active, ...FULL_SCHOLARSHIP_ORDERS }, select: { id: true } }),
    prisma.sirahOrder.findMany({ where: sirahBillingMonthSets(window.start, code, owedIds, planPaidIds).pending, select: { id: true } }),
    sirahFeeMonthRows(now),
  ]);
  const [activeIds, scholarshipIds, pendingIds] = [ids(activeRows), ids(scholarshipRows), ids(pendingRows)];
  const lines = feeMonth.rows.map((row) => row.line).filter((line) => line.partnerCode === code);
  const lineById = new Map(lines.map((line) => [line.orderId, line]));
  const students = orders.map((order): SirahPartnerStudent => {
    const status: SirahPartnerMonthStatus = !activeIds.has(order.id)
      ? "Not active"
      : scholarshipIds.has(order.id)
        ? "Scholarship"
        : pendingIds.has(order.id)
          ? "Pending"
          : "Paid";
    const line = status === "Paid" || status === "Pending" ? lineById.get(order.id) : undefined;
    const fee = line ? Math.max(0, line.feeMinor) : 0;
    return {
      id: order.id,
      reference: order.reference,
      name: order.user.fullName,
      email: order.user.email,
      phone: order.phoneE164 ?? "",
      country: order.countryName ?? "",
      plan: order.plan,
      currency: order.currency,
      feeMinor: order.amountMinor,
      status,
      amountMinor: !line ? null : line.paid ? fee - Math.min(fee, Math.max(0, line.refundMinor)) : fee,
      method: sirahMethodLabel(order.method || "NOT_RECORDED"),
    };
  });
  const count = (status: SirahPartnerMonthStatus) => students.filter((s) => s.status === status).length;
  const config = SIRAH_PARTNERS.find((partner) => partner.code === code);
  return {
    code,
    name: partnerLabel(code),
    tgaSharePercent: config?.tgaSharePercent ?? null,
    monthName: window.monthName,
    start: window.start,
    end: window.end,
    students,
    totals: {
      students: students.length,
      active: students.length - count("Not active"),
      paid: count("Paid"),
      pending: count("Pending"),
      scholarships: count("Scholarship"),
    },
    revenue: sumSirahFeeMonth(lines),
  };
}

/** Every partner that has at least one student, for the Overview section. */
export async function sirahPartnerReports(now = new Date()) {
  const codes = await sirahPartnerCodes();
  const reports = await Promise.all(codes.map((code) => sirahPartnerReport(code, now)));
  return reports.filter((report) => report.students.length > 0);
}

/** The roster to share with the collaborator: one line per student with this
 * billing month's status and amount, in the student's own currency. */
export async function sirahPartnerCsv(code: string, now = new Date()) {
  const report = await sirahPartnerReport(code, now);
  const month = report.monthName;
  const csv = [
    [
      "Billing month",
      "Reference",
      "Name",
      "Email",
      "Phone",
      "Country",
      "Plan",
      "Currency",
      "Agreed monthly fee",
      `${month} status`,
      `${month} amount`,
      "Payment method",
      "Referral partner",
    ].join(","),
    ...report.students.map((student) =>
      [
        month,
        student.reference,
        student.name,
        student.email,
        student.phone,
        student.country,
        student.plan,
        student.currency,
        minorToDecimal(student.feeMinor, student.currency),
        student.status,
        student.amountMinor === null ? "" : minorToDecimal(student.amountMinor, student.currency),
        student.method,
        report.name,
      ]
        .map(sirahCsvCell)
        .join(","),
    ),
  ].join("\r\n");
  const slug = code.replace(/[^a-z0-9-]/gi, "").toLowerCase() || "partner";
  return { csv, filename: `sirah-${slug}-students-${sirahBillingMonthKey(report.start)}.csv` };
}
