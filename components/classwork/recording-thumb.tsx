"use client";

import * as React from "react";
import { VineOrnament } from "@/components/app/brand-mark";

/* A recording's thumbnail that never shows a broken image. A blank or
 * whitespace-only URL counts as no thumbnail, and an image that fails to load
 * swaps to the brand placeholder. Display only: the URL is used as given. */

/** The soft brand wash with a faint vine line, shown when there is no frame. */
export function ThumbPlaceholder({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <span aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(120%_90%_at_100%_0%,color-mix(in_oklab,var(--primary)_55%,transparent),transparent_65%),radial-gradient(90%_80%_at_0%_100%,color-mix(in_oklab,var(--gold)_22%,transparent),transparent_70%)]" />
      <VineOrnament className="absolute inset-0 h-full w-full text-hero-foreground opacity-[0.14]" />
      {children}
    </>
  );
}

/** The thumbnail image when it loads; otherwise `children` (the placeholder). */
export function RecordingThumb({ src, className, children }: { src?: string | null; className?: string; children: React.ReactNode }) {
  const url = src?.trim() || null;
  const [failed, setFailed] = React.useState<string | null>(null);
  const ref = React.useRef<HTMLImageElement>(null);
  // A server-rendered image can fail before hydration, when onError is not yet attached.
  React.useEffect(() => {
    const img = ref.current;
    if (url && img && img.complete && img.naturalWidth === 0) setFailed(url);
  }, [url]);
  if (!url || failed === url) return <>{children}</>;
  // eslint-disable-next-line @next/next/no-img-element -- Bunny's CDN thumbnail
  return <img ref={ref} src={url} alt="" className={className} onError={() => setFailed(url)} />;
}
