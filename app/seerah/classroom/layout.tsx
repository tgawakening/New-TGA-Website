import type { Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders, appThemeColor } from "@/components/app/app-providers";
import { ViewerTimeZoneSync } from "@/components/viewer-time-zone-sync";
import { FilePreviewHost } from "@/components/files/file-preview-host";

/* The classroom (student and teaching pages). Every page renders inside the
 * AppShell, so it carries the app providers like the (app) group does.
 * ViewerTimeZoneSync reports the browser's time zone so class times render in
 * the viewer's own zone. Each page still runs its own access check. */
export const viewport: Viewport = { themeColor: appThemeColor };

export default function ClassroomLayout({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      <ViewerTimeZoneSync />
      {/* Opens the in-app file viewer for links marked data-file-preview. */}
      <FilePreviewHost />
      {children}
    </AppProviders>
  );
}
