"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/* Dark mode: next-themes writes `class="dark"` on <html> from an inline script
 * that runs before first paint (so no flash of the wrong theme). Light is the
 * default (the launch pass: clean and readable first); dark and "system" stay
 * one tap away in the account menu, and a saved choice always wins. color-scheme is left to the app tokens
 * (styles/app-theme.css) so pages outside the app shell are untouched. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      enableColorScheme={false}
      disableTransitionOnChange
      storageKey="tga-app-theme"
    >
      {children}
    </NextThemesProvider>
  );
}

const subscribe = () => () => {};
/** True once hydrated, without a setState-in-effect. */
function useMounted() {
  return React.useSyncExternalStore(subscribe, () => true, () => false);
}

const OPTIONS = [
  { value: "light", label: "Light", Icon: SunIcon },
  { value: "dark", label: "Dark", Icon: MoonIcon },
  { value: "system", label: "System", Icon: MonitorIcon },
] as const;

/** A three-way segmented control (radio group semantics). */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const current = mounted ? (theme ?? "system") : null;
  return (
    <div role="radiogroup" aria-label="Colour theme" className={cn("inline-flex rounded-full border border-border bg-muted p-1", className)}>
      {OPTIONS.map(({ value, label, Icon }) => {
        const checked = current === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => setTheme(value)}
            className={cn(
              "inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:text-foreground",
              checked && "bg-card text-foreground shadow-card",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            <span className="sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** One button that flips light/dark, for tight spaces (the mobile top bar). */
export function ThemeFlip({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useMounted();
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      className={cn("inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground", className)}
    >
      {dark ? <SunIcon className="size-5" aria-hidden="true" /> : <MoonIcon className="size-5" aria-hidden="true" />}
      <span className="sr-only">{dark ? "Use light theme" : "Use dark theme"}</span>
    </button>
  );
}
