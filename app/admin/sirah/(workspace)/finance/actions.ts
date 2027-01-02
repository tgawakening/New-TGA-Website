"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import {
  createExpense,
  createManualRefund,
  createPartnerRemittance,
  deleteExpense,
  deleteManualRefund,
  deletePartnerRemittance,
  FinanceRecordError,
  markManualRefundSent,
  markPartnerRemittancePaid,
  saveFxRates,
  updateExpense,
} from "@/services/finance-records.service";

const PAGE = "/admin/sirah/finance";
/** Shows the same month figures (financeMonthView). */
const TEACHER_PAGE = "/seerah/classroom/teaching/revenue";

/** Server actions are public POST endpoints: every one re-checks the role.
 * Finance records are kept by the Super Admin and Admins; Managers view only. */
async function requireFinanceEditor() {
  const access = await getSirahWorkspaceAccess();
  if (!access) redirect("/admin/sirah/login");
  if (access.role !== "SUPER_ADMIN") redirect(PAGE);
  return access.actor;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

function back(form: FormData, params: { notice?: string; error?: string }, anchor: string): never {
  const query = new URLSearchParams();
  const period = text(form, "period");
  if (/^\d{4}-\d{2}$/.test(period)) query.set("period", period);
  if (params.notice) query.set("notice", params.notice);
  if (params.error) query.set("error", params.error);
  redirect(`${PAGE}?${query.toString()}#${anchor}`);
}

async function run(form: FormData, anchor: string, notice: string, action: (actor: Awaited<ReturnType<typeof requireFinanceEditor>>) => Promise<unknown>) {
  const actor = await requireFinanceEditor();
  try {
    await action(actor);
  } catch (error) {
    if (error instanceof FinanceRecordError) back(form, { error: error.message }, anchor);
    console.error("[finance] record action failed", error instanceof Error ? error.name : "error");
    back(form, { error: "That could not be saved. Please try again." }, anchor);
  }
  revalidatePath(PAGE);
  revalidatePath(TEACHER_PAGE);
  back(form, { notice }, anchor);
}

export async function addManualRefund(form: FormData) {
  await run(form, "finance-refunds", "Manual refund recorded.", actor => createManualRefund({
    studentName: text(form, "studentName"), orderId: text(form, "orderId"), currency: text(form, "currency"), amount: text(form, "amount"),
    account: text(form, "account"), occurredOn: text(form, "occurredOn"), status: text(form, "status"), note: text(form, "note"),
  }, actor));
}

export async function sendManualRefund(form: FormData) {
  await run(form, "finance-refunds", "Refund marked sent.", actor => markManualRefundSent(text(form, "id"), text(form, "sentOn"), actor));
}

export async function removeManualRefund(form: FormData) {
  await run(form, "finance-refunds", "Manual refund removed.", actor => deleteManualRefund(text(form, "id"), actor));
}

export async function addPartnerRemittance(form: FormData) {
  await run(form, "finance-partner", "Partner remittance recorded.", actor => createPartnerRemittance({
    partnerName: text(form, "partnerName"), periodMonth: text(form, "periodMonth"), currency: text(form, "currency"),
    amount: text(form, "amount"), status: text(form, "status"), note: text(form, "note"),
  }, actor));
}

export async function payPartnerRemittance(form: FormData) {
  await run(form, "finance-partner", "Remittance marked paid.", actor => markPartnerRemittancePaid(text(form, "id"), actor));
}

export async function removePartnerRemittance(form: FormData) {
  await run(form, "finance-partner", "Partner remittance removed.", actor => deletePartnerRemittance(text(form, "id"), actor));
}

export async function updateFxRates(form: FormData) {
  const rates: Record<string, string> = {};
  for (const [key, value] of form.entries())
    if (key.startsWith("rate:") && typeof value === "string") rates[key.slice(5)] = value;
  const code = text(form, "newCurrency");
  if (code && !text(form, "newRate")) back(form, { error: "Enter a rate for the new currency." }, "finance-rates");
  if (code) rates[code] = text(form, "newRate");
  await run(form, "finance-rates", "Rates saved.", actor => saveFxRates(rates, actor));
}

const expenseInput = (form: FormData) => ({
  periodMonth: text(form, "periodMonth"), category: text(form, "category"), account: text(form, "account"), label: text(form, "label"), currency: text(form, "currency"), amount: text(form, "amount"), note: text(form, "note"),
});

export async function addExpense(form: FormData) {
  await run(form, "finance-expenses", "Entry added.", actor => createExpense(expenseInput(form), actor));
}

export async function editExpense(form: FormData) {
  await run(form, "finance-expenses", "Entry saved.", actor => updateExpense(text(form, "id"), expenseInput(form), actor));
}

export async function removeExpense(form: FormData) {
  await run(form, "finance-expenses", "Entry removed.", actor => deleteExpense(text(form, "id"), actor));
}
