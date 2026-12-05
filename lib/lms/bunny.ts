import "server-only";
import { createHash, createHmac } from "crypto";
import { LmsContentError } from "./content";

/**
 * Protected Bunny Stream playback. A recording stores only the Bunny video
 * GUID; students get an embed URL signed here, on the server, per request.
 *
 * Bunny's embed token authentication: token = SHA256_HEX(tokenAuthKey +
 * videoId + expires), expires in UNIX seconds. Together with the library's
 * allowed-referrer domain lock, a copied embed URL stops working at
 * `expires` and does not play on another site. BUNNY_STREAM_TOKEN_AUTH_KEY
 * and BUNNY_STREAM_API_KEY are read only in this module and never leave the
 * server.
 */

/** How long a signed embed URL can be opened. A fresh one is issued each time the player opens. */
export const BUNNY_EMBED_TOKEN_SECONDS = 14400;

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EXACT_GUID = new RegExp(`^${GUID.source}$`, "i");

export class BunnyConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BunnyConfigError";
  }
}

function env(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function libraryId() {
  const id = env("BUNNY_STREAM_LIBRARY_ID");
  return id && /^\d+$/.test(id) ? id : null;
}

/** Whether protected playback can be signed on this server. */
export function bunnyConfigured() {
  return Boolean(libraryId() && env("BUNNY_STREAM_TOKEN_AUTH_KEY"));
}

/** Whether admins can upload files straight to the library (needs the API key too). */
export function bunnyUploadConfigured() {
  return bunnyConfigured() && Boolean(env("BUNNY_STREAM_API_KEY"));
}

/** Accepts a bare GUID or any Bunny URL containing one; returns the lowercase GUID. */
export function cleanBunnyVideoId(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new LmsContentError("Paste the Bunny video ID.");
  const match = raw.length <= 1024 ? raw.match(GUID) : null;
  if (!match) throw new LmsContentError("That is not a Bunny video ID. Copy the video's ID (for example 1a2b3c4d-…) from the Bunny Stream library.");
  return match[0].toLowerCase();
}

/**
 * When BUNNY_STREAM_API_KEY is set, confirm the video exists in this library
 * before it is saved, so a mistyped ID is caught by the admin, not a student.
 */
export async function verifyBunnyVideo(videoId: string) {
  const library = libraryId();
  if (!library || !env("BUNNY_STREAM_TOKEN_AUTH_KEY")) throw new LmsContentError("Bunny video is not configured on this server yet. Use a public link, or ask for Bunny Stream to be set up.");
  const apiKey = env("BUNNY_STREAM_API_KEY");
  if (!apiKey) return;
  let response: Response;
  try {
    response = await fetch(`https://video.bunnycdn.com/library/${library}/videos/${videoId}`, {
      headers: { AccessKey: apiKey, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new LmsContentError("Could not reach Bunny to check that video. Please try again.");
  }
  if (response.status === 404) throw new LmsContentError("No video with that ID is in the Bunny library.");
  if (!response.ok) throw new LmsContentError("Bunny could not confirm that video. Please try again.");
}

/** A short-lived, token-signed embed URL. Server-side only. */
export function signedBunnyEmbed(videoId: string, now = new Date()) {
  const library = libraryId();
  const key = env("BUNNY_STREAM_TOKEN_AUTH_KEY");
  if (!library || !key) throw new BunnyConfigError("Bunny Stream is not configured.");
  if (!EXACT_GUID.test(videoId)) throw new BunnyConfigError("Stored Bunny video ID is malformed.");
  const expires = Math.floor(now.getTime() / 1000) + BUNNY_EMBED_TOKEN_SECONDS;
  const token = createHash("sha256").update(`${key}${videoId}${expires}`).digest("hex");
  const url = new URL(`https://iframe.mediadelivery.net/embed/${library}/${videoId}`);
  url.searchParams.set("token", token);
  url.searchParams.set("expires", String(expires));
  return { src: url.toString(), expiresAt: new Date(expires * 1000) };
}

function cdnHost() {
  const host = env("BUNNY_STREAM_CDN_HOSTNAME")?.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return host && /^[a-z0-9.-]+$/i.test(host) ? host : null;
}

/**
 * The library's pull zone has URL token authentication on, so its direct URLs
 * (thumbnails included) need a CDN token. That is signed with the pull zone's
 * own "URL Token Authentication Key" (CDN > Pull Zone > Security), not the
 * Stream embed key, so it has its own variable.
 */
function cdnTokenKey() {
  return env("BUNNY_STREAM_CDN_TOKEN_KEY");
}

/** How long a signed thumbnail URL is valid; it is fetched straight away by the server. */
const BUNNY_CDN_TOKEN_SECONDS = 300;

export type BunnyTokenFormat = "advanced" | "sha256" | "md5";
const TOKEN_FORMATS: BunnyTokenFormat[] = ["advanced", "sha256", "md5"];

/** Base64 made URL-safe as Bunny's reference code does: + -> -, / -> _, no = padding. */
const urlSafe = (base64: string) => base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * The three URL token authentication versions a pull zone can be on, each as
 * in Bunny's reference implementation (BunnyWay/BunnyCDN.TokenAuthentication)
 * and docs (cdn/security/token-authentication), for the simple case: no IP,
 * no token_path, no extra query parameters, query-string form, expires in
 * UNIX seconds.
 *  - advanced: "HS256-" + flags + base64url(HMAC-SHA256(key, path + expires)).
 *    flags is "1-" only when an IP is signed; none is, so it is empty.
 *  - sha256:   base64url(SHA256(key + path + expires))
 *  - md5:      base64url(MD5(key + path + expires)) (legacy basic)
 */
function signedCdnUrl(format: BunnyTokenFormat, host: string, key: string, path: string, now: Date) {
  const expires = String(Math.floor(now.getTime() / 1000) + BUNNY_CDN_TOKEN_SECONDS);
  let token: string;
  if (format === "advanced") {
    const flags = "";
    token = "HS256-" + flags + urlSafe(createHmac("sha256", key).update(path).update(expires).digest("base64"));
  } else {
    token = urlSafe(createHash(format).update(`${key}${path}${expires}`).digest("base64"));
  }
  return `https://${host}${path}?token=${token}&expires=${expires}`;
}

/** The token format this pull zone accepted, learned on the first thumbnail that loads. */
let thumbFormat: BunnyTokenFormat | null = null;

type ThumbFetch = { image: ArrayBuffer } | { image: null; status: number };

const MAX_THUMB_BYTES = 5 * 1024 * 1024;

/** Fetches one signed URL; an image only on HTTP 200 with an image body. Never exposes the URL. */
async function fetchThumb(url: string): Promise<ThumbFetch> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  } catch {
    return { image: null, status: 0 };
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    return { image: null, status: response.status };
  }
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (type && !type.startsWith("image/")) {
    await response.body?.cancel().catch(() => undefined);
    return { image: null, status: response.status };
  }
  const image = await response.arrayBuffer().catch(() => null);
  return image && image.byteLength > 0 && image.byteLength <= MAX_THUMB_BYTES ? { image } : { image: null, status: response.status };
}

/**
 * A video's thumbnail bytes from the token-protected CDN, for the server-side
 * proxy only; null when not configured or not available. The pull zone may be
 * on any token version, so until one has worked each is tried in order
 * [advanced, sha256, md5] and the first that returns an image is remembered;
 * after that only that format is signed. If Bunny then refuses the remembered
 * format (401/403, e.g. the zone's settings changed), it is forgotten and the
 * next request tries all three again. One log line per resolution; the token,
 * key and signed URL are never logged or returned.
 */
export async function fetchBunnyThumbnail(videoId: string, now = new Date()): Promise<ArrayBuffer | null> {
  const host = cdnHost();
  const key = cdnTokenKey();
  if (!host || !key || !EXACT_GUID.test(videoId)) return null;
  const path = `/${videoId.toLowerCase()}/thumbnail.jpg`;

  const known = thumbFormat;
  if (known) {
    const result = await fetchThumb(signedCdnUrl(known, host, key, path, now));
    if (result.image) return result.image;
    if ((result.status === 401 || result.status === 403) && thumbFormat === known) thumbFormat = null;
    return null;
  }

  let lastStatus = 0;
  for (const format of TOKEN_FORMATS) {
    const result = await fetchThumb(signedCdnUrl(format, host, key, path, now));
    if (result.image) {
      thumbFormat = format;
      console.info(JSON.stringify({ event: "bunny.thumb", format }));
      return result.image;
    }
    lastStatus = result.status;
  }
  console.info(JSON.stringify({ event: "bunny.thumb", format: "none", status: lastStatus }));
  return null;
}

/** Whether a string is exactly a Bunny video GUID. */
export const isBunnyVideoId = (value: string) => EXACT_GUID.test(value);

/**
 * Bunny's poster image, served through the app (the CDN needs a token the
 * browser must not hold). Null when the CDN is not configured, so the branded
 * card shows instead; a failed image falls back the same way.
 */
export function bunnyThumbnailUrl(videoId: string) {
  return cdnHost() && cdnTokenKey() && EXACT_GUID.test(videoId) ? `/api/classwork/recordings/${videoId.toLowerCase()}/thumbnail` : null;
}

/**
 * How long a direct-upload authorization stays valid. It is scoped to the
 * one video just created, and long enough for a multi-GB file on a slow
 * connection to finish or resume.
 */
export const BUNNY_UPLOAD_AUTH_SECONDS = 12 * 60 * 60;
export const BUNNY_TUS_ENDPOINT = "https://video.bunnycdn.com/tusupload";

export type BunnyUploadTicket = { endpoint: string; libraryId: string; videoId: string; expires: number; signature: string };

/**
 * Creates an empty video in the library with the API key (server-side), then
 * signs a TUS upload authorization for that video only:
 * SHA256_HEX(libraryId + apiKey + expires + videoId). The browser uploads the
 * file straight to Bunny with it; the API key never leaves the server, and the
 * signature cannot be used for any other video or any other API call.
 */
export async function createBunnyUpload(title: string, now = new Date()): Promise<BunnyUploadTicket> {
  const library = libraryId();
  const apiKey = env("BUNNY_STREAM_API_KEY");
  if (!library || !apiKey || !env("BUNNY_STREAM_TOKEN_AUTH_KEY")) throw new LmsContentError("Direct upload needs Bunny Stream to be configured on this server (library ID, API key and token key).");
  let response: Response;
  try {
    response = await fetch(`https://video.bunnycdn.com/library/${library}/videos`, {
      method: "POST",
      headers: { AccessKey: apiKey, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.slice(0, 191) || "Recording" }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new LmsContentError("Could not reach Bunny to start the upload. Please try again.");
  }
  const body = (await response.json().catch(() => null)) as { guid?: unknown } | null;
  const videoId = response.ok && typeof body?.guid === "string" && EXACT_GUID.test(body.guid) ? body.guid.toLowerCase() : null;
  if (!videoId) throw new LmsContentError("Bunny did not accept the new video. Please try again.");
  const expires = Math.floor(now.getTime() / 1000) + BUNNY_UPLOAD_AUTH_SECONDS;
  const signature = createHash("sha256").update(`${library}${apiKey}${expires}${videoId}`).digest("hex");
  return { endpoint: BUNNY_TUS_ENDPOINT, libraryId: library, videoId, expires, signature };
}

/** The route that issues a fresh signed embed for one recording. */
export const bunnyEmbedPath = (resourceId: string) => `/api/sirah/lms/bunny-embed/${encodeURIComponent(resourceId)}`;
