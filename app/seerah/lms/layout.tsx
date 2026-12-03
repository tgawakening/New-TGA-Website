import type { Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders, appThemeColor } from "@/components/app/app-providers";

/* The legacy LMS landing renders inside the AppShell like the classroom. */
export const viewport: Viewport = { themeColor: appThemeColor };

export default function SeerahLmsLayout({ children }: { children: ReactNode }) {
  return <AppProviders>{children}</AppProviders>;
}
