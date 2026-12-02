"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";

/** Design preview only: `?theme=light|dark` pins the theme for review and screenshots. */
export function PreviewTheme({ theme }: { theme: "light" | "dark" | null }) {
  const { setTheme } = useTheme();
  useEffect(() => {
    if (theme) setTheme(theme);
  }, [theme, setTheme]);
  return null;
}
