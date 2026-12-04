import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ProgressRing } from "./progress-ring";
import { VineOrnament } from "./brand-mark";

/** Generated cover art: the deep brand ground, a soft gradient wash and a faint vine line. */
export function CoverArt({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("relative block overflow-hidden bg-hero text-hero-foreground", className)}>
      <span className="absolute inset-0 bg-[radial-gradient(90%_120%_at_100%_0%,color-mix(in_oklab,var(--primary)_50%,transparent),transparent_65%),radial-gradient(70%_100%_at_0%_100%,color-mix(in_oklab,var(--gold)_18%,transparent),transparent_70%)]" />
      <VineOrnament className="absolute inset-0 h-full w-full opacity-[0.14]" />
    </span>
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
