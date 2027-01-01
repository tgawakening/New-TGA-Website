import { NextResponse } from "next/server";
import { manualPaymentBanner } from "@/services/sirah-manual-payment.service";

export const dynamic = "force-dynamic";

/** The scrolling student banner: its text, or null when staff have it off. */
export async function GET() {
  return NextResponse.json({ text: await manualPaymentBanner() }, { headers: { "Cache-Control": "public, max-age=60" } });
}
