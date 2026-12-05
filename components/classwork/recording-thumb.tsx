"use client";

import * as React from "react";
import { PlayIcon } from "lucide-react";
import { VineOrnament } from "@/components/app/brand-mark";
import { cn } from "@/lib/utils";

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

/**
 * A light scrim over a real frame, so whatever sits on top always has
 * contrast: a little darker in the centre (the play button) and along the
 * bottom (the label), clear elsewhere so the frame still reads.
 */
function ThumbScrim() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgb(0_0_0/0.30)_0%,rgb(0_0_0/0.12)_32%,transparent_55%),linear-gradient(to_top,rgb(0_0_0/0.58)_0%,rgb(0_0_0/0.18)_30%,transparent_55%)]"
    />
  );
}

/**
 * A play button that stays visible on any frame, light or dark: a
 * semi-opaque dark disc with a thin light ring, a soft shadow and a crisp
 * white triangle. It lifts gently when the surrounding `group` is hovered or
 * focused (not under reduced motion). Decorative: the card or button around
 * it carries the label.
 */
export function PlayBadge({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex items-center justify-center rounded-full bg-black/60 text-white shadow-[0_8px_24px_-6px_rgb(0_0_0/0.6)] ring-1 ring-white/75 backdrop-blur-[2px] transition-[transform,background-color,box-shadow] duration-200 ease-out",
        "group-hover:bg-black/70 group-hover:shadow-[0_12px_28px_-8px_rgb(0_0_0/0.7)] group-focus-visible:bg-black/70",
        "motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:scale-105 motion-reduce:transition-colors",
        size === "lg" ? "size-16" : size === "md" ? "size-14" : "size-9",
      )}
    >
      <PlayIcon className={cn("fill-current drop-shadow-[0_1px_1px_rgb(0_0_0/0.35)]", size === "lg" ? "ml-1 size-7" : size === "md" ? "ml-0.5 size-6" : "ml-px size-4")} strokeWidth={2.25} />
    </span>
  );
}

/** The thumbnail image (under a contrast scrim) when it loads; otherwise `children` (the placeholder). */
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
  return (
    <>
      <img ref={ref} src={url} alt="" className={className} onError={() => setFailed(url)} />
      <ThumbScrim />
    </>
  );
}
