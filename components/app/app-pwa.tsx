"use client";

import * as React from "react";
import { toast } from "sonner";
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

type Device = "ios" | "android" | "desktop";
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
  const ready = React.useSyncExternalStore(noop, () => true, () => false);
  const standalone = useStandalone();
  const platform = React.useSyncExternalStore<Device>(noop, device, () => "desktop");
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
          {platform === "ios" ? (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-base leading-relaxed">
              <li>Open this page in <strong>Safari</strong>.</li>
              <li>Tap <strong>Share</strong> (the square with an arrow), then <strong>Add to Home Screen</strong>.</li>
              <li>Keep <strong>Open as Web App</strong> on if you see it, then tap <strong>Add</strong>.</li>
            </ol>
          ) : platform === "android" ? (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-base leading-relaxed">
              <li>Open this page in <strong>Chrome</strong>.</li>
              <li>Tap the <strong>⋮ menu</strong> at the top right.</li>
              <li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.</li>
            </ol>
          ) : (
            <p className="text-base leading-relaxed">
              In Chrome or Edge, use the install icon at the right of the address bar, or the browser menu’s <strong>Install app</strong> option. On a
              phone, open this page there and follow the same button.
            </p>
          )}
          <p className="text-sm text-muted-foreground">If you opened this link inside WhatsApp or another app, open it in your phone’s browser first.</p>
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
