"use client";

import * as React from "react";
import { toast } from "sonner";
import { applyUpdate, pwaServerSnapshot, pwaSnapshot, pwaSubscribe, startPwa } from "@/lib/pwa/client";

const UPDATE_TOAST = "tga-app-update";
// Once per document: the shell remounts on every page, the offer should not.
let offered = false;

/** Installable-app plumbing for the signed-in shell: registers the worker and,
 * when a new deploy is waiting, offers it in a toast that stays until the
 * student acts. The app works the same if the worker never registers. */
export function AppPwa() {
  const { updateReady } = React.useSyncExternalStore(pwaSubscribe, pwaSnapshot, pwaServerSnapshot);

  React.useEffect(() => {
    startPwa();
  }, []);

  React.useEffect(() => {
    if (!updateReady || offered) return;
    offered = true;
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

  return null;
}
