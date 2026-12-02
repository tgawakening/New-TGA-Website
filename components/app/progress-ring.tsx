import { cn } from "@/lib/utils";

/**
 * A progress ring. `celebrate` (only when something is complete) adds one soft
 * gold bloom; reduced-motion users get the finished state without the motion.
 */
export function ProgressRing({
  value,
  max,
  size = 96,
  stroke = 9,
  label,
  celebrate = false,
  children,
  className,
}: {
  value: number;
  max: number;
  size?: number;
  stroke?: number;
  /** Accessible description, e.g. "5 of 6 tasks handed in". */
  label: string;
  celebrate?: boolean;
  children?: React.ReactNode;
  className?: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const complete = max > 0 && value >= max;
  return (
    <div role="img" aria-label={label} className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      {celebrate && complete && (
        <span aria-hidden="true" className="absolute inset-0 rounded-full bg-gold/40 motion-safe:animate-[app-celebrate_1.4s_var(--ease-enter)_1_both]" />
      )}
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={complete ? "var(--gold)" : "var(--primary)"}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - ratio)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children}
      </span>
    </div>
  );
}
