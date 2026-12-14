/* A student hands in work as uploaded files and/or a shared Google Docs link
 * (typed notes are no longer collected; old ones still display). This checks
 * the link on both sides: the form for instant feedback, submitTask for the
 * rule that counts. Pure: no database, safe in a client component. */

export const HANDIN_LINK_MAX = 1024;

/** Hosts we treat as a Google Docs / Drive link (any other https link is still
 * accepted, with a nudge). */
const GOOGLE_HOSTS = new Set(["docs.google.com", "drive.google.com"]);

export type HandinLinkCheck =
  | { ok: true; link: string | null; google: boolean }
  | { ok: false; error: string };

/** Trim, add a missing https://, and check the result is a plain https URL
 * of up to 1,024 characters. An empty field is fine (null). */
export function checkHandinLink(raw: string): HandinLinkCheck {
  let link = raw.trim();
  if (!link) return { ok: true, link: null, google: false };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(link)) link = `https://${link}`;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return { ok: false, error: "That does not look like a link. Copy it from the Share button in Google Docs and paste it here." };
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || link.length > HANDIN_LINK_MAX) {
    return { ok: false, error: "Use a valid https:// link of up to 1,024 characters." };
  }
  return { ok: true, link, google: GOOGLE_HOSTS.has(url.hostname.toLowerCase()) };
}
