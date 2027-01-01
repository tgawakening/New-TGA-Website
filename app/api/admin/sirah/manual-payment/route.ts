import { checkSirahOrigin, privateJson, sirahFullAdmin, sirahResponseError } from "@/lib/sirah/http";
import { manualMethodVerified } from "@/lib/sirah/config";
import { SirahError } from "@/services/sirah-registration.service";
import { adminManualPaymentSettings, saveManualPaymentSettings } from "@/services/sirah-manual-payment.service";

/** The manual-payment bank account, QR image and student notice. Full admins only. */
const respond = (settings: Awaited<ReturnType<typeof adminManualPaymentSettings>>) =>
  // Student pages also need the server's own switch for bank transfer.
  privateJson({ ...settings, shownToStudents: manualMethodVerified("BANK_TRANSFER") });

export async function GET(request: Request) {
  try {
    await sirahFullAdmin(request);
    return respond(await adminManualPaymentSettings());
  } catch (error) { return sirahResponseError(error); }
}

export async function POST(request: Request) {
  try {
    checkSirahOrigin(request);
    const actor = await sirahFullAdmin(request);
    if (Number(request.headers.get("content-length") || 0) > 2 * 1024 * 1024) throw new SirahError("The QR image must be 1 MB or smaller.", 413);
    const form = await request.formData().catch(() => null);
    const details = form?.get("details");
    let body: unknown = null;
    try { body = typeof details === "string" ? JSON.parse(details) : null; } catch { /* refused below */ }
    if (!form || !body || typeof body !== "object" || Array.isArray(body)) throw new SirahError("Invalid settings.");
    const file = form.get("qr");
    return respond(await saveManualPaymentSettings(actor, body as Record<string, unknown>, {
      file: file instanceof File && file.size ? file : null,
      remove: form.get("removeQr") === "true",
    }));
  } catch (error) { return sirahResponseError(error); }
}
