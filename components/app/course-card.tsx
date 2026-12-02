import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProgressRing } from "./progress-ring";

/** Generated cover art: a band of eight-point stars in the brand hue. */
export function CoverArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 112" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={className}>
      <defs>
        <pattern id="tga-cover-star" width="40" height="40" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="var(--primary-foreground)" strokeOpacity="0.28" strokeWidth="1.4">
            <rect x="10" y="10" width="20" height="20" />
            <rect x="10" y="10" width="20" height="20" transform="rotate(45 20 20)" />
          </g>
        </pattern>
        <linearGradient id="tga-cover-fade" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="var(--primary)" />
          <stop offset="1" stopColor="var(--primary)" stopOpacity="0.82" />
        </linearGradient>
      </defs>
      <rect width="320" height="112" fill="url(#tga-cover-fade)" />
      <rect width="320" height="112" fill="url(#tga-cover-star)" />
      <circle cx="276" cy="30" r="12" fill="var(--live)" />
      <circle cx="282" cy="26" r="11" fill="var(--primary)" />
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
            <h3 className="text-lg leading-snug font-semibold">{title}</h3>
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
