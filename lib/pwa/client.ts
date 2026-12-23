/* Browser-only: import it from client components.
 *
 * The student app in the browser: registers the site-wide worker (/sw.js,
 * scope "/"), notices when a new deploy's worker is waiting, and keeps the
 * install prompt. Module-level state, so it is set up once per document even
 * though every page renders its own AppShell.
 *
 * Progressive enhancement only. Without service-worker support, outside a
 * secure context, or in development, nothing registers and every page works
 * the same. The Sīrah Admin worker (scope /admin/) is never touched. */

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type PwaState = {
  /** A new version (a newer worker) is installed and waiting for the user. */
  updateReady: boolean;
  /** The browser offered its own install prompt (Chrome, Edge, Android). */
  canPrompt: boolean;
  /** Installed on this browser: during this visit, on an earlier one (a flag
   * kept in localStorage), or as the browser reports it (getInstalledRelatedApps). */
  installed: boolean;
};

type RelatedApp = { platform: string; url?: string; id?: string };

const WORKER_URL = "/sw.js";
const UPDATE_CHECK_MIN_MS = 60 * 1000;
const UPDATE_CHECK_EVERY_MS = 30 * 60 * 1000;
const RENEW_URL = "/api/session/renew";
const RENEW_MIN_MS = 60 * 60 * 1000;
/** Kept across visits: the beforeinstallprompt event never fires again once
 * the app is installed, so without it an installed student browsing in a tab
 * would be offered the install again. */
const INSTALLED_KEY = "tga-pwa-installed";

let state: PwaState = { updateReady: false, canPrompt: false, installed: false };
const listeners = new Set<() => void>();
let installPrompt: InstallPromptEvent | null = null;
let registration: ServiceWorkerRegistration | null = null;
let started = false;
let renewing = false;
let reloading = false;
let lastUpdateCheck = 0;
let lastRenewal = 0;

function rememberInstalled(installed: boolean) {
  try {
    if (installed) window.localStorage.setItem(INSTALLED_KEY, "1");
    else window.localStorage.removeItem(INSTALLED_KEY);
  } catch {
    // Storage blocked (private mode, settings): this visit still knows.
  }
}
function wasInstalled() {
  try {
    return window.localStorage.getItem(INSTALLED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Ask the browser whether this app is installed (Chromium only; the manifest
 * lists itself under related_applications for this). Absent elsewhere, where
 * the stored flag stands as it is. */
function checkInstalled() {
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<RelatedApp[]> };
  if (typeof nav.getInstalledRelatedApps !== "function") return;
  void nav
    .getInstalledRelatedApps()
    .then((apps) => {
      const installed = apps.some((app) => app.platform === "webapp");
      rememberInstalled(installed);
      // Not installed clears a stale flag (uninstalled since), so the offer returns.
      set({ installed });
    })
    .catch(() => undefined);
}

function set(next: Partial<PwaState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

export const pwaSubscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const pwaSnapshot = () => state;
const SERVER_STATE: PwaState = { updateReady: false, canPrompt: false, installed: false };
export const pwaServerSnapshot = () => SERVER_STATE;

/** The root registration only (an exact "/" scope), never /admin/. */
const isRootScope = (reg: ServiceWorkerRegistration) => new URL(reg.scope).pathname === "/";

function watch(reg: ServiceWorkerRegistration) {
  // Only an update counts: the very first worker has no controller to replace.
  const offer = () => {
    if (reg.waiting && navigator.serviceWorker.controller) set({ updateReady: true });
  };
  offer();
  reg.addEventListener("updatefound", () => {
    const next = reg.installing;
    next?.addEventListener("statechange", () => {
      if (next.state === "installed") offer();
    });
  });
}

/** Ask the browser to look for a new deploy, at most once a minute. */
export function checkForUpdate() {
  const now = Date.now();
  if (!registration || now - lastUpdateCheck < UPDATE_CHECK_MIN_MS) return;
  lastUpdateCheck = now;
  void registration.update().catch(() => undefined);
}

/** Swap to the waiting worker, then reload once it is in control. */
export function applyUpdate() {
  const waiting = registration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  reloading = true;
  waiting.postMessage({ type: "SKIP_WAITING" });
  // If the swap never reports back, reload anyway: the page must not hang.
  window.setTimeout(() => window.location.reload(), 4000);
}

/** Show the browser's install prompt. Returns false when it cannot (iOS, or not offered). */
export async function promptInstall(): Promise<boolean> {
  const offered = installPrompt;
  if (!offered) return false;
  installPrompt = null;
  set({ canPrompt: false });
  try {
    await offered.prompt();
    const choice = await offered.userChoice;
    if (choice.outcome === "accepted") {
      rememberInstalled(true);
      set({ installed: true });
    }
    return true;
  } catch {
    return false;
  }
}

/** Keep the student signed in: ask the server to extend the session (it does
 * so at most once a day, and only for a student's own valid session). At most
 * once an hour per document. Only the signed-in shell starts it (public pages
 * call startPwa with renew: false), so this never runs for a signed-out visitor. */
function renewSession() {
  const now = Date.now();
  if (now - lastRenewal < RENEW_MIN_MS) return;
  lastRenewal = now;
  void fetch(RENEW_URL, { method: "POST", credentials: "same-origin", cache: "no-store" }).catch(() => undefined);
}

/** The install prompt as captured before hydration by the inline script on
 * /install (EARLY_INSTALL_CAPTURE): Chrome can fire beforeinstallprompt before
 * React mounts, and it never fires a second time for the same page. */
export const EARLY_PROMPT_KEY = "__tgaInstallPrompt";
export const EARLY_INSTALL_CAPTURE = `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.${EARLY_PROMPT_KEY}=e;});`;

/** Set up once per document. Safe to call from every render of the shell.
 * renew: false for public pages (/install), which may be open signed out;
 * the signed-in shell keeps the default and starts renewal even when a public
 * page set the rest up earlier in the same document. */
export function startPwa({ renew = true }: { renew?: boolean } = {}) {
  if (typeof window === "undefined") return;
  if (renew && !renewing) {
    renewing = true;
    // Opening or returning to the app renews the session, with or without a worker.
    renewSession();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") renewSession();
    });
  }
  if (started) return;
  started = true;

  const early = (window as unknown as Record<string, InstallPromptEvent | undefined>)[EARLY_PROMPT_KEY];
  if (early) {
    installPrompt = early;
    rememberInstalled(false);
    set({ canPrompt: true, installed: false });
  }

  if (wasInstalled()) set({ installed: true });
  checkInstalled();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event as InstallPromptEvent;
    // Chromium offers this only while the app is not installed: a stored flag is stale.
    rememberInstalled(false);
    set({ canPrompt: true, installed: false });
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    rememberInstalled(true);
    set({ installed: true, canPrompt: false });
  });

  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  const sw = navigator.serviceWorker;

  if (process.env.NODE_ENV !== "production") {
    // Dev chunks are not content-hashed: a cache-first worker would serve
    // stale code. Remove a root worker left over from a local production run.
    void sw.getRegistrations().then((regs) => regs.filter(isRootScope).forEach((reg) => void reg.unregister()));
    return;
  }

  sw.addEventListener("controllerchange", () => {
    if (!reloading) return;
    reloading = false;
    window.location.reload();
  });

  void sw
    .register(WORKER_URL, { scope: "/", updateViaCache: "none" })
    .then((reg) => {
      registration = reg;
      lastUpdateCheck = Date.now();
      watch(reg);
      // Coming back to the app (switching tabs, reopening the installed app)
      // is when a phone is most likely to be on an old version.
      const onVisible = () => {
        if (document.visibilityState === "visible") checkForUpdate();
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", onVisible);
      window.setInterval(onVisible, UPDATE_CHECK_EVERY_MS);
    })
    .catch(() => undefined);
}
