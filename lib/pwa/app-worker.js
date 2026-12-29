/* TGA student app: the site-wide service worker (scope "/").
 * Served by app/sw.js/route.ts, which replaces __TGA_BUILD_REVISION__ with the
 * deploy's git SHA. Every deploy therefore ships a byte-different worker
 * (the browser sees an update) and its own cache names (old ones are deleted
 * on activate).
 *
 * The site never depends on this worker. It only intercepts, and only for
 * same-origin GET requests:
 *   - page navigations: network-first. A copy is kept only of public pages
 *     (text/html, 200, no "private" / "no-store"), and is used only when the
 *     network fails, or is slow AND a copy exists. Signed-in pages are
 *     private/no-store, so they are never stored: offline they get the
 *     offline page.
 *   - /_next/static/*: content-hashed, so cache-first.
 *   - public media (fonts, brand, images, next/image): stale-while-revalidate.
 * Everything else (all of /api, /admin, RSC and prefetch requests, file
 * downloads, Range requests, this worker, the kill sentinel) is not touched:
 * the browser fetches it from the network as if there were no worker.
 *
 * The Sīrah Admin worker (lib/sirah/admin-worker.js, scope /admin/) controls
 * admin pages; this worker also leaves every /admin path alone.
 *
 * Kill switch: see lib/pwa/kill.ts. */
/* global self, caches */

const REVISION = "__TGA_BUILD_REVISION__";
const PREFIX = "tga-app-";
const STATIC_CACHE = `${PREFIX}static-${REVISION}`;
const MEDIA_CACHE = `${PREFIX}media-${REVISION}`;
const PAGES_CACHE = `${PREFIX}pages-${REVISION}`;
const CURRENT = [STATIC_CACHE, MEDIA_CACHE, PAGES_CACHE];
const KILL_URL = "/pwa-kill.json";
const NAV_TIMEOUT_MS = 5000;
const KILL_CHECK_MS = 10 * 60 * 1000;
const MEDIA_MAX_ENTRIES = 150;
const PAGES_MAX_ENTRIES = 40;

let killed = false;
let lastKillCheck = 0;

/* ---------- lifecycle ---------- */

self.addEventListener("install", (event) => {
  // First install: take over straight away (there is nothing to replace).
  // An update waits, so the page can offer "A new version is available" and
  // swap only when the student taps Update (see the message handler).
  if (!self.registration.active) event.waitUntil(self.skipWaiting());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith(PREFIX) && !CURRENT.includes(key)).map((key) => caches.delete(key)));
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
        } catch {
          /* not supported: plain fetch is used */
        }
      }
      await self.clients.claim();
      await checkKill(true);
    })(),
  );
});

/* ---------- kill switch ---------- */

async function checkKill(force) {
  const now = Date.now();
  if (killed || (!force && now - lastKillCheck < KILL_CHECK_MS)) return;
  lastKillCheck = now;
  try {
    const response = await fetch(KILL_URL, { cache: "no-store", credentials: "omit" });
    if (!response.ok) return;
    const body = await response.json();
    if (body && body.disabled === true) await selfDestruct();
  } catch {
    /* offline or sentinel unavailable: keep running */
  }
}

async function selfDestruct() {
  killed = true;
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => key.startsWith(PREFIX)).map((key) => caches.delete(key)));
  await self.registration.unregister();
}

/* ---------- routing ---------- */

function bypass(url, request) {
  const path = url.pathname;
  return (
    path === "/api" ||
    path.startsWith("/api/") ||
    path === "/admin" ||
    path.startsWith("/admin/") ||
    path === "/sw.js" ||
    path === KILL_URL ||
    path === "/manifest.webmanifest" ||
    url.searchParams.has("_rsc") ||
    request.headers.has("rsc") ||
    request.headers.has("next-router-prefetch") ||
    request.headers.has("range")
  );
}

const isStatic = (url) => url.pathname.startsWith("/_next/static/");
const isMedia = (url) =>
  url.pathname.startsWith("/_next/image") ||
  url.pathname.startsWith("/fonts/") ||
  url.pathname.startsWith("/brand/") ||
  url.pathname.startsWith("/images/") ||
  url.pathname.startsWith("/redesign/") ||
  url.pathname === "/favicon.ico" ||
  /^\/[^/]+\.(?:webp|png|jpe?g|svg|avif|gif|woff2?)$/i.test(url.pathname);

self.addEventListener("fetch", (event) => {
  if (killed) return;
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || bypass(url, request)) return;

  if (request.mode === "navigate") {
    event.respondWith(navigate(event));
    event.waitUntil(checkKill(false));
    return;
  }
  if (isStatic(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (isMedia(url)) {
    event.respondWith(staleWhileRevalidate(event, request));
  }
  // Anything else: no respondWith, so the browser goes to the network.
});

/* ---------- strategies ---------- */

function cacheablePage(response) {
  if (!response || response.status !== 200 || response.type !== "basic" || response.redirected) return false;
  const type = response.headers.get("content-type") || "";
  const control = (response.headers.get("cache-control") || "").toLowerCase();
  return type.includes("text/html") && !control.includes("no-store") && !control.includes("private");
}

async function navigate(event) {
  const request = event.request;
  const network = (async () => {
    const preloaded = await event.preloadResponse;
    const response = preloaded || (await fetch(request));
    if (cacheablePage(response)) {
      const copy = response.clone();
      event.waitUntil(caches.open(PAGES_CACHE).then((cache) => cache.put(request, copy)).then(() => trim(PAGES_CACHE, PAGES_MAX_ENTRIES)));
    }
    return response;
  })();
  // Keep the worker alive until the network settles, even if a cached copy answered first.
  event.waitUntil(network.then(() => undefined, () => undefined));

  const cached = await caches.match(request, { cacheName: PAGES_CACHE }).catch(() => undefined);
  if (!cached) {
    // Nothing stored (every signed-in page): wait for the network, however slow.
    try {
      return await network;
    } catch {
      return offlinePage();
    }
  }
  // A public page we have a copy of: the network still wins unless it fails
  // or takes longer than NAV_TIMEOUT_MS.
  try {
    return await Promise.race([network, new Promise((resolve) => setTimeout(() => resolve(cached), NAV_TIMEOUT_MS))]);
  } catch {
    return cached;
  }
}

// Storage can fail (a full or evicted quota, notably in an installed iOS app).
// That must never fail the request: a page whose scripts do not load cannot
// even be signed in to.
async function cacheFirst(request) {
  let cache = null;
  try {
    cache = await caches.open(STATIC_CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
  } catch {
    cache = null;
  }
  const response = await fetch(request);
  if (cache && response.ok && response.type === "basic") {
    try {
      await cache.put(request, response.clone());
    } catch {
      /* not stored: the next load fetches it again */
    }
  }
  return response;
}

async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(MEDIA_CACHE);
  const hit = await cache.match(request);
  const refresh = fetch(request).then(async (response) => {
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
      await trim(MEDIA_CACHE, MEDIA_MAX_ENTRIES);
    }
    return response;
  });
  if (hit) {
    event.waitUntil(refresh.catch(() => undefined));
    return hit;
  }
  return refresh;
}

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if (keys.length > max) await Promise.all(keys.slice(0, keys.length - max).map((key) => cache.delete(key)));
}

function offlinePage() {
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#141d33"><title>You're offline · TGA</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:max(24px,env(safe-area-inset-top)) 24px max(24px,env(safe-area-inset-bottom));box-sizing:border-box;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:#141d33;color:#ede9df}main{max-width:420px;padding:32px 28px;border-radius:22px;background:#1b2742;border:1px solid rgba(237,234,223,.12);box-shadow:0 20px 50px -22px rgba(0,0,0,.6)}p{margin:0 0 16px;line-height:1.6;color:#c9c3b6}.eyebrow{font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:#aeaab5}h1{margin:0 0 12px;font-family:Georgia,"Times New Roman",serif;font-size:30px;line-height:1.15;font-weight:600;color:#ede9df}a{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border-radius:9px;background:#2bb6a3;color:#06211c;text-decoration:none;font-weight:600}</style></head>
<body><main><p class="eyebrow">The Global Awakening</p><h1>You're offline</h1><p>This page needs the internet to load. Check your connection, then try again.</p><a href="">Try again</a></main></body></html>`,
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
