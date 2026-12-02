import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { appArabic, appSans } from "@/lib/app-fonts";
import { ThemeProvider } from "@/components/app/theme";

/* The signed-in app (new design system). Only routes inside this group get
 * the app fonts, the theme provider and, through [data-ui="app"] on the
 * shell, the app tokens. Every other route is untouched.
 *
 * The font variables are published on :root (while the shell is mounted) so
 * portalled dialogs and menus get the same faces as the page. */

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f6f1" },
    { media: "(prefers-color-scheme: dark)", color: "#12191e" },
  ],
};

const fontVariables = `:root:has([data-ui="app"]){--app-font-ui:${appSans.style.fontFamily};--app-font-arabic:${appArabic.style.fontFamily};}`;

export default function AppGroupLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <style precedence="default" href="tga-app-fonts">
        {fontVariables}
      </style>
      <div className={`${appSans.variable} ${appArabic.variable}`}>{children}</div>
    </ThemeProvider>
  );
}
