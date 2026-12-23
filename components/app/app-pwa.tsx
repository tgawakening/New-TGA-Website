"use client";

import * as React from "react";
import { toast } from "sonner";
import Link from "next/link";
import { WifiOffIcon } from "lucide-react";
import { applyUpdate, promptInstall, pwaServerSnapshot, pwaSnapshot, pwaSubscribe, startPwa } from "@/lib/pwa/client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/* The installable app inside the signed-in shell (AppShell): registers the
 * site worker, offers a new deploy in a toast, and gives students a way to
 * install the app on any device (the browser's own prompt where there is one,
 * step-by-step help otherwise), mirroring the Sīrah Admin app
 * (components/sirah/admin-app.tsx). Everything here is optional: without a
 * worker or an install, every page works the same. */

const UPDATE_TOAST = "tga-app-update";
// Once per document: the shell remounts on every page, the offer should not.
let updateOffered = false;

export type Device = "ios" | "android" | "desktop";
type InstallContext = { install: () => void; installing: boolean };
const Install = React.createContext<InstallContext | null>(null);

const noop = () => () => {};
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
function subscribeStandalone(listener: () => void) {
  const media = window.matchMedia("(display-mode: standalone)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
function device(): Device {
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  return /Android/i.test(navigator.userAgent) ? "android" : "desktop";
}
/** A browser built into another app (WhatsApp, Instagram, Facebook, …), which
 * cannot install a web app: the page has to be opened in the real browser. */
function inAppBrowser() {
  return /WhatsApp|FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\/|Snapchat|TikTok|musical_ly|BytedanceWebview|LinkedInApp|Pinterest|Twitter|; wv\)/i.test(navigator.userAgent);
}
/** Safari itself on iPhone/iPad (not Chrome, Firefox or Edge for iOS), the browser
 * with Add to Home Screen. Only meaningful when device() is "ios". */
function iosSafari() {
  return !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|YaBrowser|DuckDuckGo/i.test(navigator.userAgent);
}

/** The device family; "desktop" before hydration. */
export function useDevice() {
  return React.useSyncExternalStore<Device>(noop, device, () => "desktop");
}
/** True inside another app's built-in browser; false before hydration. */
export function useInAppBrowser() {
  return React.useSyncExternalStore(noop, inAppBrowser, () => false);
}
/** True in Safari on iPhone/iPad; false before hydration and elsewhere. */
export function useIosSafari() {
  return React.useSyncExternalStore(noop, () => device() === "ios" && iosSafari(), () => false);
}
/** True once the page has hydrated (the browser-only checks above are real). */
export function useHydrated() {
  return React.useSyncExternalStore(noop, () => true, () => false);
}
/** The install state outside the signed-in shell (the public /install page):
 * starts the PWA client without session renewal, so a signed-out visitor
 * never calls the renew endpoint. */
export function usePwaState() {
  React.useEffect(() => {
    startPwa({ renew: false });
  }, []);
  return React.useSyncExternalStore(pwaSubscribe, pwaSnapshot, pwaServerSnapshot);
}

/** Install the app: null when it is already installed, running as the app, or before hydration. */
export function useAppInstall() {
  return React.useContext(Install);
}

/** True while the page runs as the installed app (no browser chrome). */
export function useStandalone() {
  return React.useSyncExternalStore(subscribeStandalone, isStandalone, () => false);
}

export function AppPwaProvider({ children }: { children: React.ReactNode }) {
  const { updateReady, installed } = React.useSyncExternalStore(pwaSubscribe, pwaSnapshot, pwaServerSnapshot);
  const ready = useHydrated();
  const standalone = useStandalone();
  const platform = useDevice();
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [installing, setInstalling] = React.useState(false);

  React.useEffect(() => {
    startPwa();
  }, []);

  React.useEffect(() => {
    if (!updateReady || updateOffered) return;
    updateOffered = true;
    toast("A new version is available", {
      id: UPDATE_TOAST,
      description: "Update to get the latest changes. It takes a second.",
      duration: Infinity,
      action: {
        label: "Update",
        onClick: (event) => {
          // Keep this toast (sonner closes it otherwise) and turn it into progress.
          event.preventDefault();
          toast.loading("Updating…", { id: UPDATE_TOAST, description: undefined, duration: Infinity });
          applyUpdate();
        },
      },
    });
  }, [updateReady]);

  React.useEffect(() => {
    if (installed) setHelpOpen(false);
  }, [installed]);

  const install = React.useCallback(async () => {
    setInstalling(true);
    try {
      // The browser's own prompt where it offered one; otherwise the steps,
      // unless the app turns out to be installed already (no steps to give).
      if (!(await promptInstall()) && !pwaSnapshot().installed) setHelpOpen(true);
    } finally {
      setInstalling(false);
    }
  }, []);
  const value = React.useMemo(() => ({ install: () => void install(), installing }), [install, installing]);

  return (
    <Install.Provider value={ready && !standalone && !installed ? value : null}>
      {children}
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-2rem)] overflow-y-auto">
          <DialogTitle className="pr-10 font-display text-2xl">Add TGA to your home screen</DialogTitle>
          <DialogDescription className="text-base leading-relaxed text-muted-foreground">
            Open your classes, recordings and tasks from their own icon, full screen. You stay signed in as you are now.
          </DialogDescription>
          <InstallSteps platform={platform} />
          <p className="text-sm text-muted-foreground">If you opened this link inside WhatsApp or another app, open it in your phone’s browser first.</p>
          <p className="text-sm text-muted-foreground">
            Step-by-step help, also to share with a classmate:{" "}
            <Link href="/install" className="font-semibold text-primary underline underline-offset-4" onClick={() => setHelpOpen(false)}>
              tga-awakening.com/install
            </Link>
          </p>
          <button
            type="button"
            onClick={() => setHelpOpen(false)}
            className="inline-flex min-h-12 items-center justify-center rounded-lg bg-primary px-5 font-semibold text-primary-foreground transition-colors duration-200 hover:bg-primary/90"
          >
            Got it
          </button>
        </DialogContent>
      </Dialog>
    </Install.Provider>
  );
}

/** The manual install steps for a device: the help dialog here and the
 * /install page (where the browser offers no one-tap prompt) share them.
 * inBrowser: already in the right browser, so no "Open this page in …" step. */
export function InstallSteps({ platform, inBrowser = false }: { platform: Device; inBrowser?: boolean }) {
  return platform === "ios" ? (
    <ol className="flex list-decimal flex-col gap-2 pl-5 text-base leading-relaxed">
      {!inBrowser && <li>Open this page in <strong>Safari</strong>.</li>}
      <li>
        Tap <strong>Share</strong> (the square with an arrow; on newer iPhones it is inside the <strong>•••</strong> button), then{" "}
        <strong>Add to Home Screen</strong>.
      </li>
      <li>Keep <strong>Open as Web App</strong> on if you see it, then tap <strong>Add</strong>.</li>
    </ol>
  ) : platform === "android" ? (
    <ol className="flex list-decimal flex-col gap-2 pl-5 text-base leading-relaxed">
      {!inBrowser && <li>Open this page in <strong>Chrome</strong>.</li>}
      <li>Tap the <strong>⋮ menu</strong> at the top right.</li>
      <li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.</li>
    </ol>
  ) : (
    <p className="text-base leading-relaxed">
      In Chrome or Edge, use the install icon at the right of the address bar, or the browser menu’s <strong>Install app</strong> option. On a
      phone, open this page there and follow the same button.
    </p>
  );
}

/** A quiet line under the top bar while the device is offline. */
export function AppOfflineBanner() {
  const online = React.useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <p
      role="status"
      className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 flex items-center justify-center gap-2 border-b border-border bg-muted px-4 py-2.5 text-center text-sm font-medium text-foreground lg:top-0"
    >
      <WifiOffIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      You’re offline. Reconnect to load new pages or send your work.
    </p>
  );
}
