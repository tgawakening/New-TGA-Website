import {
  checkSirahOrigin,
  sirahUser,
  sirahResponseError,
  privateJson,
} from "@/lib/sirah/http";
import { submitSirahEvidence } from "@/services/sirah-receipts.service";
import { SirahError } from "@/services/sirah-registration.service";
import { sirahReceiptEvidenceSchema } from "@/lib/sirah/registration-payment";
import { readDirectUpload, verifyDirectUpload } from "@/lib/sirah/direct-upload";
import { validateSirahReceipt } from "@/services/sirah-receipts.service";
import { readSirahMultipart } from "@/lib/sirah/multipart";
export const runtime = "nodejs";

/** A consent flag the request sent ("true" / "false"), or undefined when the
 * request left it out (submitSirahEvidence then uses the order's record). */
function flag(value: FormDataEntryValue | null) {
  return typeof value === "string" && value !== "" ? value === "true" : undefined;
}

/* Only the receipt is required: the order id comes from the path, and every
 * detail field, the terms version and the consent flags are optional
 * (submitSirahEvidence fills them from the order). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    checkSirahOrigin(request);
    const user = await sirahUser((await params).id);
    const body = await readSirahMultipart(request).catch(() => {
      throw new SirahError("Upload a JPG, PNG, WebP or PDF receipt up to 4 MB.", 413);
    });
    let input: unknown;
    try {
      input = JSON.parse(String(body.get("details") || "{}"));
    } catch {
      throw new SirahError("Please check the payment-submission fields.");
    }
    const parsed = sirahReceiptEvidenceSchema.safeParse(input);
    if (!parsed.success)
      throw new SirahError("Please check the payment-submission fields.");
    const token = body.get("receiptToken");
    const file = body.get("receipt");
    let content;
    if (typeof token === "string" && token) {
      const uploaded = await verifyDirectUpload(token, "evidence", (await params).id, user.id);
      const checked = await validateSirahReceipt(await readDirectUpload(uploaded.key), uploaded.filename);
      content = { ...checked, data: Buffer.alloc(0), storageKey: uploaded.key };
    } else if (file instanceof File && file.size) {
      content = { data: new Uint8Array(await file.arrayBuffer()), name: file.name };
    } else throw new SirahError("A payment receipt is required.");
    const consents = {
      earlyServiceRequested: flag(body.get("earlyServiceRequested")),
      digitalContentConsented: flag(body.get("digitalContentConsented")),
    };
    return privateJson(
      await submitSirahEvidence(
        (await params).id,
        user.id,
        parsed.data,
        content,
        String(body.get("acceptedTermsVersion") || "") || undefined,
        consents.earlyServiceRequested === undefined && consents.digitalContentConsented === undefined
          ? undefined
          : consents,
      ),
    );
  } catch (error) {
    return sirahResponseError(error);
  }
}
