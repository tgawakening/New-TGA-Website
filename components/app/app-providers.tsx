import type { ReactNode } from "react";
import { appArabic, appSans, appSerif } from "@/lib/app-fonts";
import { ThemeProvider } from "@/components/app/theme";

/* Everything a signed-in page needs before it renders the AppShell: the theme
 * provider (light / dark / system, no flash) and the app faces. Shared by
 * every layout whose pages render the shell: the (app) group, the classroom
 * and the account dashboard. Presentation only.
 *
 * The font variables are published on :root (while the shell is mounted) so
 * portalled dialogs and menus get the same faces as the page. */

const fontVariables = `:root:has([data-ui="app"]){--app-font-ui:${appSans.style.fontFamily};--app-font-display:${appSerif.style.fontFamily};--app-font-arabic:${appArabic.style.fontFamily};}`;

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <style precedence="default" href="tga-app-fonts">
        {fontVariables}
      </style>
      <div className={`${appSans.variable} ${appSerif.variable} ${appArabic.variable}`}>{children}</div>
    </ThemeProvider>
  );
}

/** The browser chrome colour for signed-in pages, in both themes. */
export const appThemeColor = [
  { media: "(prefers-color-scheme: light)", color: "#fcfcfa" },
  { media: "(prefers-color-scheme: dark)", color: "#121418" },
];
