"use client";

import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/** Toasts on the app tokens. Rendered inside the shell, so it inherits them. */
function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={(resolvedTheme as ToasterProps["theme"]) ?? "system"}
      position="bottom-right"
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          fontFamily: "var(--font-stack-ui)",
        } as React.CSSProperties
      }
      offset={{ bottom: "calc(5rem + env(safe-area-inset-bottom))", right: "1.5rem" }}
      mobileOffset={{ bottom: "calc(5rem + env(safe-area-inset-bottom))" }}
      {...props}
    />
  );
}

export { Toaster };
