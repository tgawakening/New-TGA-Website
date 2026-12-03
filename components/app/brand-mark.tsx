import { cn } from "@/lib/utils";

/** An eight-point star (two overlapping squares), the app's mark. Decorative. */
export function StarMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8", className)}>
      <rect x="6" y="6" width="20" height="20" rx="2.5" fill="var(--primary)" />
      <rect x="6" y="6" width="20" height="20" rx="2.5" fill="var(--primary)" transform="rotate(45 16 16)" />
      <circle cx="16" cy="16" r="4.2" fill="var(--live)" />
    </svg>
  );
}

export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-3", className)}>
      <StarMark />
      <span className="flex flex-col leading-tight">
        <span className="font-display text-[1.0625rem] font-semibold tracking-tight">The Global Awakening</span>
        <span className="mt-0.5 text-[0.8125rem] text-muted-foreground">Sīrah · Beyond Chronology</span>
      </span>
    </span>
  );
}

/** The brand's eight-point star, drawn in gold hairlines. Decorative. */
export function StarOrnament({ className = "size-16" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <g fill="none" stroke="var(--gold-line)" strokeWidth="1.25">
        <rect x="14" y="14" width="36" height="36" />
        <rect x="14" y="14" width="36" height="36" transform="rotate(45 32 32)" />
        <circle cx="32" cy="32" r="8" />
      </g>
      <circle cx="32" cy="32" r="2.5" fill="var(--primary)" />
    </svg>
  );
}
