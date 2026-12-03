import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders, appThemeColor } from "@/components/app/app-providers";

/* The signed-in app (new design system). Routes inside this group get the
 * app fonts, the theme provider and, through [data-ui="app"] on the shell,
 * the app tokens. Every other route is untouched. */

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: appThemeColor };

export default function AppGroupLayout({ children }: { children: ReactNode }) {
  return <AppProviders>{children}</AppProviders>;
}
