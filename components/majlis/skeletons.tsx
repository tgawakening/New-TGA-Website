import { Skeleton } from "@/components/ui/skeleton";

/* Loading shapes that match the real layouts, so nothing jumps on arrival. */

export function ConversationListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading conversations" className="flex h-full flex-col">
      <div className="flex min-h-16 items-center justify-between border-b border-border px-4">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-8 w-24 rounded-full" />
      </div>
      <div className="flex flex-col gap-1 px-2 py-3">
        <Skeleton className="mx-3 mb-2 h-3 w-16" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex min-h-16 items-center gap-3 px-3">
            <Skeleton className="size-10 rounded-xl" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-5/6" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConversationSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading conversation" className="flex h-full flex-col">
      <div className="flex min-h-16 items-center gap-3 border-b border-border px-5">
        <Skeleton className="size-10 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-5 px-5 pb-6">
        {[60, 40, 72, 30].map((w, i) => (
          <div key={i} className={i % 3 === 2 ? "flex flex-row-reverse gap-2.5" : "flex gap-2.5"}>
            {i % 3 !== 2 && <Skeleton className="size-9 rounded-full" />}
            <div className={i % 3 === 2 ? "flex flex-col items-end gap-2" : "flex flex-col gap-2"}>
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-14 rounded-2xl" style={{ width: `${w * 0.6}vw`, maxWidth: "28rem" }} />
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-border p-3">
        <Skeleton className="h-14 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export function DirectorySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading members" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-12 w-full rounded-full" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5">
            <div className="flex items-center gap-3">
              <Skeleton className="size-12 rounded-full" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
            <div className="flex gap-2">
              <Skeleton className="h-6 w-16 rounded-full" />
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function QueueSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading reports" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 rounded-lg" />
        ))}
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-16 w-full rounded-lg" />
          <div className="flex gap-2">
            {[0, 1, 2, 3].map((j) => (
              <Skeleton key={j} className="h-9 w-24 rounded-full" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SponsorSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-6 text-lg">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6">
            <div className="flex items-center gap-3">
              <Skeleton className="size-12 rounded-full" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {[0, 1, 2].map((j) => (
                <Skeleton key={j} className="h-16 rounded-lg" />
              ))}
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
