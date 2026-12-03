import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProgressRing } from "./progress-ring";

/** Generated cover art: the deep brand ground with one quiet eight-point star. */
export function CoverArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 112" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id="tga-cover-glow" cx="1" cy="0" r="1">
          <stop offset="0" stopColor="white" stopOpacity="0.09" />
          <stop offset="0.6" stopColor="white" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="320" height="112" fill="var(--hero)" />
      <rect width="320" height="112" fill="url(#tga-cover-glow)" />
      <g fill="none" stroke="var(--hero-foreground)" strokeOpacity="0.14" strokeWidth="0.8">
        <rect x="236" y="-4" width="72" height="72" />
        <rect x="236" y="-4" width="72" height="72" transform="rotate(45 272 32)" />
        <circle cx="272" cy="32" r="50" />
      </g>
    </svg>
  );
}

export function CourseCard({
  title,
  href,
  done,
  total,
  nextUp,
  newActivity = 0,
}: {
  title: string;
  href: string;
  done: number;
  total: number;
  nextUp: { label: string; href: string } | null;
  newActivity?: number;
}) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <Card className="h-full gap-0 overflow-hidden p-0 sm:p-0">
      <div className="relative h-28">
        <CoverArt className="absolute inset-0 h-full w-full" />
        {newActivity > 0 && (
          <Badge tone="neutral" className="absolute top-3 left-3 bg-card text-foreground shadow-card">
            <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
            {newActivity} new
            <span className="sr-only"> updates in this course</span>
          </Badge>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <ProgressRing value={done} max={total} size={64} stroke={7} label={`${done} of ${total} classes so far`}>
            <span className="text-sm font-semibold tabular-nums">{percent}%</span>
          </ProgressRing>
          <div className="min-w-0">
            <h3 className="font-display text-xl leading-snug font-semibold tracking-[-0.01em]">{title}</h3>
            <p className="text-sm text-muted-foreground">
              {total ? `${done} of ${total} classes so far` : "Classes will appear here once scheduled"}
            </p>
          </div>
        </div>
        {nextUp && (
          <p className="text-base">
            <span className="text-muted-foreground">Next up: </span>
            <span className="font-semibold">{nextUp.label}</span>
          </p>
        )}
        <Button asChild variant="secondary" className="mt-auto self-start">
          <Link href={href}>
            Open classroom
            <ArrowRightIcon aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </Card>
  );
}
