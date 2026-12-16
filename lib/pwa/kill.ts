import "server-only";

/* Kill switch for the site-wide service worker (lib/pwa/app-worker.js).
 *
 * To recover from a bad release without waiting for every browser:
 *   1. Set TGA_PWA_KILL=1 in the server environment and restart (or redeploy).
 *      It is read at request time, not baked into the build.
 *   2. Two things then happen, whichever reaches a browser first:
 *      - /sw.js serves a tiny replacement worker that takes over at once,
 *        deletes every tga-app-* cache and unregisters itself. Browsers fetch
 *        /sw.js (never from HTTP cache) on page loads and on app focus.
 *      - /pwa-kill.json says {"disabled":true}. A running worker reads it on
 *        activate and at most every 10 minutes while pages are opened, then
 *        deletes its caches and unregisters itself.
 *   3. Pages keep working throughout: they never need the worker.
 *   To re-enable, remove TGA_PWA_KILL (or set it to anything but "1") and
 *   restart; the app registers the normal worker again on the next visit.
 *
 * Only the root worker is affected; the Sīrah Admin worker (/admin/) is not. */
export function pwaKilled() {
  return process.env.TGA_PWA_KILL === "1";
}

/** The replacement worker /sw.js serves while the kill switch is on. */
export const KILL_WORKER = `/* TGA: the app worker is switched off (TGA_PWA_KILL). Clean up and leave. */
self.addEventListener("install", (event) => { event.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("tga-app-")).map((key) => caches.delete(key)));
    await self.registration.unregister();
  })());
});
`;
