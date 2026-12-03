import type { Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders, appThemeColor } from "@/components/app/app-providers";

/* The account page (registration, course access, payments) renders inside the
 * AppShell like the rest of the signed-in product. Presentation only. */
export const viewport: Viewport = { themeColor: appThemeColor };

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppProviders>{children}</AppProviders>;
}
