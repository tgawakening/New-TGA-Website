import "server-only";
import { auth, sheets, type sheets_v4 } from "@googleapis/sheets";

/* Google Sheets access for the management register sheet, as a service
 * account. The sheet must be shared with the key's client_email as Editor.
 *
 * Env (both required; the sync is off until they are set):
 *   SIRAH_REGISTER_SHEET_ID   the spreadsheet id from its URL
 *   SIRAH_SHEETS_SA_JSON      the whole service-account JSON key file, base64
 */

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export type RegisterSheetConfig = { sheetId: string; email: string; privateKey: string };

/** The decoded key's client_email and private_key. Errors never quote the
 * value, so no key material reaches the logs. */
function serviceAccount(encoded: string) {
  let creds: unknown;
  try {
    creds = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  } catch {
    throw new Error("SIRAH_SHEETS_SA_JSON is not base64 of a JSON key file.");
  }
  const { client_email, private_key } = (creds ?? {}) as { client_email?: unknown; private_key?: unknown };
  if (typeof client_email !== "string" || !client_email || typeof private_key !== "string" || !private_key)
    throw new Error("SIRAH_SHEETS_SA_JSON has no client_email or private_key.");
  return { email: client_email, privateKey: private_key };
}

/** Null until both variables are set; throws if the key cannot be read. */
export function registerSheetConfig(): RegisterSheetConfig | null {
  const sheetId = process.env.SIRAH_REGISTER_SHEET_ID?.trim();
  const encoded = process.env.SIRAH_SHEETS_SA_JSON?.trim();
  return sheetId && encoded ? { sheetId, ...serviceAccount(encoded) } : null;
}

/** An authorized Sheets v4 client for the service account. */
export function registerSheetsClient(config: RegisterSheetConfig): sheets_v4.Sheets {
  const client = new auth.JWT({ email: config.email, key: config.privateKey, scopes: [SCOPE] });
  return sheets({ version: "v4", auth: client });
}
