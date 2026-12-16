"use client";

import * as React from "react";
import { startPwa } from "@/lib/pwa/client";

/** Installable-app plumbing for the signed-in shell. Renders nothing; the app
 * works the same if the worker never registers. */
export function AppPwa() {
  React.useEffect(() => {
    startPwa();
  }, []);
  return null;
}
