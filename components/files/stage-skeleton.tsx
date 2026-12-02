import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/* Loading shapes for the viewer: a page rail and a page, matching the real layout. */

export function PageSkeleton({ width, ratio = 1.414, className }: { width: number; ratio?: number; className?: string }) {
  return <Skeleton className={cn("rounded-md bg-card shadow-card", className)} style={{ width, height: Math.round(width * ratio) }} />;
}

export function StageSkeleton({ showRail }: { showRail: boolean }) {
  return (
    <div className="flex min-h-0 flex-1" aria-hidden="true">
      {showRail && (
        <div className="hidden w-40 shrink-0 flex-col gap-3 border-r border-border bg-card p-3 lg:flex">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="mx-auto h-36 w-28" />
          ))}
        </div>
      )}
      <div className="flex flex-1 justify-center bg-muted p-4">
        <Skeleton className="aspect-[1/1.414] w-full max-w-3xl bg-card shadow-card" />
      </div>
    </div>
  );
}
