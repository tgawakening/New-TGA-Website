import "server-only";

/* The internal document converter: a Gotenberg 8 service (LibreOffice inside)
 * running as a separate App Platform component that is NOT publicly routable.
 * The app reaches it on the private network, e.g. http://gotenberg:3000.
 *
 * Configuration (names only; values are set in App Platform, never here):
 *   GOTENBERG_URL        internal base URL of the component (required)
 *   GOTENBERG_USERNAME   optional basic-auth user, if the component enables it
 *   GOTENBERG_PASSWORD   optional basic-auth password
 *
 * Only the file's bytes and a generic filename are sent; no student data. */

export const GOTENBERG_TIMEOUT_MS = 150_000;

export class ConverterNotConfigured extends Error {}
export class ConverterFailed extends Error {
  constructor(public readonly code: "converter-failed" | "converter-timeout") {
    super(code);
  }
}

export function gotenbergConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.GOTENBERG_URL?.trim());
}

/** Office document bytes -> PDF bytes. `extension` (e.g. "pptx") tells LibreOffice the format. */
export async function convertToPdf(bytes: Uint8Array, extension: string, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  const base = env.GOTENBERG_URL?.trim();
  if (!base) throw new ConverterNotConfigured("GOTENBERG_URL is not set.");
  const safeExt = /^[a-z0-9]{1,5}$/.test(extension) ? extension : "bin";
  const form = new FormData();
  // A neutral name: the original filename never leaves the app.
  form.append("files", new Blob([bytes as BlobPart]), `document.${safeExt}`);
  const headers: Record<string, string> = { "Gotenberg-Output-Filename": "preview" };
  const user = env.GOTENBERG_USERNAME?.trim();
  if (user) headers.Authorization = `Basic ${Buffer.from(`${user}:${env.GOTENBERG_PASSWORD ?? ""}`).toString("base64")}`;

  let response: Response;
  try {
    response = await fetcher(`${base.replace(/\/+$/, "")}/forms/libreoffice/convert`, {
      method: "POST",
      body: form,
      headers,
      signal: AbortSignal.timeout(GOTENBERG_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    throw new ConverterFailed(name === "TimeoutError" || name === "AbortError" ? "converter-timeout" : "converter-failed");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ConverterFailed(response.status === 503 || response.status === 504 ? "converter-timeout" : "converter-failed");
  }
  const pdf = new Uint8Array(await response.arrayBuffer());
  // "%PDF-": refuse anything that is not a PDF rather than store it as one.
  if (pdf.length < 5 || String.fromCharCode(...pdf.subarray(0, 5)) !== "%PDF-") throw new ConverterFailed("converter-failed");
  return pdf;
}
