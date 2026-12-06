import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkSirahOrigin,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { recordAdminAction } from "@/lib/audit/admin-log";
import {
  createManualDiscountCode,
  deactivateManualDiscountCode,
  listManualDiscountCodes,
} from "@/lib/sirah/manual-discount";
import { SirahError } from "@/services/sirah-registration.service";

const schema = z
  .object({
    code: z.string().trim().max(64).optional(),
    amountMinor: z.number().int().positive().max(100_000_000),
    email: z.union([z.string().email().max(254), z.literal("")]).optional(),
    maxRedemptions: z.number().int().min(1).max(100_000).optional(),
    // Omitted = the original PK monthly bank/JazzCash code. CARD = Stripe checkout
    // in the chosen catalogue market; the amount is checked against that market.
    paymentScope: z.enum(["MANUAL", "CARD"]).optional(),
    market: z.string().trim().toUpperCase().regex(/^[A-Z]{2,5}$/).optional(),
    plan: z.enum(["MONTHLY", "ANNUAL"]).optional(),
  })
  .strict();

const deactivateSchema = z.object({ id: z.string().min(1).max(64), deactivate: z.literal(true) }).strict();

// Env full-admin or a DB SIRAH_REVIEWER may manage codes; viewers may not.
async function requireDiscountManager(request: Request) {
  const access = await getSirahWorkspaceAccess(request);
  if (!access?.canCreateDiscountCodes)
    throw new SirahError("You are not authorised to manage discount codes.", 401);
}

export async function GET(request: Request) {
  try {
    checkSirahOrigin(request);
    await requireDiscountManager(request);
    return privateJson({ rows: await listManualDiscountCodes() });
  } catch (error) {
    return sirahResponseError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    checkSirahOrigin(request);
    await requireDiscountManager(request);
    const parsed = deactivateSchema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    await deactivateManualDiscountCode(parsed.data.id);
    return privateJson({ ok: true });
  } catch (error) {
    return sirahResponseError(error);
  }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    // Env full-admin or a DB SIRAH_REVIEWER may issue codes; viewers may not.
    const access = await getSirahWorkspaceAccess(request);
    if (!access?.canCreateDiscountCodes)
      throw new SirahError("You are not authorised to create discount codes.", 401);
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success)
      return NextResponse.json(
        {
          error: "Check the discount amount and options.",
          fields: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    const result = await createManualDiscountCode({
      code: parsed.data.code,
      amountMinor: parsed.data.amountMinor,
      email: parsed.data.email || null,
      maxRedemptions: parsed.data.maxRedemptions,
      paymentScope: parsed.data.paymentScope,
      market: parsed.data.market,
      plan: parsed.data.plan,
    });
    await recordAdminAction(access.actor, { action: "DISCOUNT_CODE_CREATED", targetType: "discount_code", targetId: result.id, details: { code: result.code, amountMinor: parsed.data.amountMinor, email: result.email || null, market: result.market, plan: result.plan } });
    return privateJson({
      code: result.code,
      id: result.id,
      maxRedemptions: result.maxRedemptions,
      email: result.email || null,
      market: result.market,
      plan: result.plan,
      currency: result.currency,
      paymentScope: result.paymentScope,
      message: `${result.paymentScope === "CARD" ? `Card discount code for ${result.market} ${result.plan.toLowerCase()}` : "Discount code"} ${result.code} created${result.email ? ` for ${result.email}` : " (unbound)"}.`,
    });
  } catch (error) {
    // Unique codeHash collision -> a code with that text already exists.
    if ((error as { code?: string }).code === "P2002")
      return NextResponse.json(
        { error: "That code already exists. Choose a different code." },
        { status: 409 },
      );
    return sirahResponseError(error);
  }
}
