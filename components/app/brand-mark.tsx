import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/brand-logo";

/** The TGA logo, the same pre-sized asset the rest of the site uses. */
export function AppLogo({ className, sizes = "176px", priority = true }: { className?: string; sizes?: string; priority?: boolean }) {
  return <BrandLogo alt="The Global Awakening" sizes={sizes} priority={priority} className={cn("h-auto w-44 select-none", className)} />;
}

export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cn("flex flex-col gap-1.5", className)}>
      <AppLogo />
      <span className="pl-1 text-[0.8125rem] text-muted-foreground">Sīrah · Beyond Chronology</span>
    </span>
  );
}

/** One flowing vine with curled tendrils and leaves, drawn in thin lines.
 * The LMS's quiet decorative texture: organic curves only, no star or polygon
 * shapes. Uses currentColor, so callers set its ink and opacity. Decorative. */
export function VineOrnament({ className = "size-16" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 120" aria-hidden="true" focusable="false" className={className} preserveAspectRatio="xMidYMid slice">
      <g fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
        <path d={VINE_STEM} />
        <path d={VINE_TENDRILS} />
        <path d={VINE_LEAVES} />
      </g>
    </svg>
  );
}

const VINE_STEM = "M-6 96 C 30 70 52 104 86 78 S 140 30 176 46 S 214 30 214 18";
const VINE_TENDRILS =
  "M40 86 c -4 -14 8 -24 18 -18 c 7 4 4 13 -3 12 M108 58 c 2 -16 18 -20 25 -10 c 4 7 -2 13 -8 9 M150 38 c -8 -12 0 -24 12 -21 c 8 2 8 11 1 12 M70 90 c 6 12 20 12 23 2";
const VINE_LEAVES =
  "M22 82 q 4 -16 20 -18 q -4 16 -20 18 z M94 72 q 12 -10 26 -2 q -12 10 -26 2 z M128 44 q 2 -16 18 -20 q -2 16 -18 20 z M186 30 q 8 -12 22 -8 q -8 12 -22 8 z";
