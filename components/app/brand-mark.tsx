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
