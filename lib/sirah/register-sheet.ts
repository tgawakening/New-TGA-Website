import "server-only";
import { auth, sheets, type sheets_v4 } from "@googleapis/sheets";

/* Google Sheets access for the management register sheet, as a service
 * account. The sheet must be shared with SIRAH_SHEETS_SA_EMAIL as Editor.
 *
 * Env (all three required; the sync is off until they are set):
 *   SIRAH_REGISTER_SHEET_ID       the spreadsheet id from its URL
 *   SIRAH_SHEETS_SA_EMAIL         the key's client_email
 *   SIRAH_SHEETS_SA_PRIVATE_KEY   the key's private_key (PEM; "\n" escapes are fine)
 */

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export type RegisterSheetConfig = { sheetId: string; email: string; privateKey: string };

export function registerSheetConfig(): RegisterSheetConfig | null {
  const sheetId = process.env.SIRAH_REGISTER_SHEET_ID?.trim();
  const email = process.env.SIRAH_SHEETS_SA_EMAIL?.trim();
  const privateKey = process.env.SIRAH_SHEETS_SA_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  return sheetId && email && privateKey ? { sheetId, email, privateKey } : null;
}

/** An authorized Sheets v4 client for the service account. */
export function registerSheetsClient(config: RegisterSheetConfig): sheets_v4.Sheets {
  const client = new auth.JWT({ email: config.email, key: config.privateKey, scopes: [SCOPE] });
  return sheets({ version: "v4", auth: client });
}
