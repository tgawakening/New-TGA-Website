import { checkSirahOrigin, privateJson, sirahFullAdmin, sirahResponseError } from "@/lib/sirah/http";
import { adminPaymentLinkSettings, savePaymentLinkSettings } from "@/services/sirah-payment-link.service";
import { SirahError } from "@/services/sirah-registration.service";

/** The WhatsApp payment-link wording. Full admins only. */
export async function GET(request: Request) {
  try {
    await sirahFullAdmin(request);
    return privateJson(await adminPaymentLinkSettings());
  } catch (error) { return sirahResponseError(error); }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await sirahFullAdmin(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SirahError("Invalid message.");
    return privateJson(await savePaymentLinkSettings(actor, body));
  } catch (error) { return sirahResponseError(error); }
}
