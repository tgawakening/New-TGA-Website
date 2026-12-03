import { cn } from "@/lib/utils";

/* Small line illustrations for empty states. Token colours only, so they
 * follow the theme. Decorative: the empty state's sentence says what it means. */

export type IllustrationName = "calendar" | "tasks" | "conversation" | "people" | "family" | "path" | "shield" | "search";

const common = { fill: "none", stroke: "var(--primary)", strokeWidth: 2.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

export function Illustration({ name, className }: { name: IllustrationName; className?: string }) {
  return (
    <svg viewBox="0 0 120 96" aria-hidden="true" className={cn("h-24 w-30", className)}>
      <ellipse cx="60" cy="86" rx="44" ry="6" fill="var(--muted)" />
      {name === "calendar" && (
        <g {...common}>
          <rect x="28" y="20" width="64" height="56" rx="10" fill="var(--card)" />
          <path d="M28 38h64M44 14v12M76 14v12" />
          <circle cx="60" cy="57" r="9" fill="var(--gold-soft)" stroke="var(--gold)" />
          <path d="M60 52v5l3 3" stroke="var(--gold)" />
        </g>
      )}
      {name === "tasks" && (
        <g {...common}>
          <rect x="32" y="14" width="56" height="64" rx="10" fill="var(--card)" />
          <path d="M44 34l5 5 9-10M44 56l5 5 9-10" />
          <path d="M66 36h10M66 58h10" stroke="var(--muted-foreground)" />
        </g>
      )}
      {name === "conversation" && (
        <g {...common}>
          <path d="M22 26a10 10 0 0 1 10-10h38a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10H44l-12 10v-10a10 10 0 0 1-10-10z" fill="var(--card)" />
          <path d="M60 46h28a10 10 0 0 1 10 10v12a10 10 0 0 1-10 10v8l-10-8H70a10 10 0 0 1-10-10z" fill="var(--brand-soft)" />
          <path d="M36 31h30M36 41h18" stroke="var(--muted-foreground)" />
        </g>
      )}
      {name === "people" && (
        <g {...common}>
          <circle cx="46" cy="36" r="11" fill="var(--card)" />
          <path d="M26 74c2-13 11-20 20-20s18 7 20 20" fill="var(--card)" />
          <circle cx="78" cy="40" r="9" fill="var(--brand-soft)" />
          <path d="M66 74c2-10 7-16 12-16s13 6 14 16" />
        </g>
      )}
      {name === "family" && (
        <g {...common}>
          <path d="M60 76S30 58 30 38a14 14 0 0 1 30-6 14 14 0 0 1 30 6c0 20-30 38-30 38z" fill="var(--card)" />
          <circle cx="60" cy="44" r="7" fill="var(--gold-soft)" stroke="var(--gold)" />
        </g>
      )}
      {name === "shield" && (
        <g {...common}>
          <path d="M60 12l28 10v20c0 18-12 30-28 36-16-6-28-18-28-36V22z" fill="var(--card)" />
          <path d="M48 44l8 8 16-16" stroke="var(--success)" />
        </g>
      )}
      {name === "search" && (
        <g {...common}>
          <circle cx="54" cy="42" r="20" fill="var(--card)" />
          <path d="M69 57l16 16" />
          <path d="M46 42h16" stroke="var(--muted-foreground)" />
        </g>
      )}
      {name === "path" && (
        <g {...common}>
          <path d="M24 72c14 0 14-22 30-22s14-24 34-24" strokeDasharray="1 7" />
          <circle cx="24" cy="72" r="6" fill="var(--card)" />
          <path d="M88 26l0-14 12 6-12 6" fill="var(--gold-soft)" stroke="var(--gold)" />
        </g>
      )}
    </svg>
  );
}
