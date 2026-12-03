import { Skeleton } from "@/components/ui/skeleton";

/* Loading shapes that match the real layouts, so nothing jumps on arrival. */

export function ConversationListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading conversations" className="flex h-full flex-col">
      <div className="flex flex-col gap-3 border-b border-border px-4 pt-4 pb-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-7 w-36" />
          <Skeleton className="h-8 w-24 rounded-full" />
        </div>
        <Skeleton className="h-10 w-full rounded-full" />
        <div className="flex gap-1.5">
          {[10, 16, 16, 16, 14].map((w, i) => (
            <Skeleton key={i} className="h-8 rounded-full" style={{ width: `${w * 0.25}rem` }} />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1 px-2 py-3">
        <Skeleton className="mx-3 mb-2 h-3 w-16" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex min-h-[4.25rem] items-center gap-3 px-3">
            <Skeleton className={i < 3 ? "size-11 rounded-xl" : "size-11 rounded-full"} />
            <div className="flex flex-1 flex-col gap-2">
              <div className="flex justify-between gap-4">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-9" />
              </div>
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
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-3 px-6 pb-6">
        <Skeleton className="mx-auto mb-2 h-6 w-20 rounded-full" />
        {[
          { mine: false, w: 22, head: true },
          { mine: false, w: 14, head: false },
          { mine: true, w: 18, head: false },
          { mine: false, w: 26, head: true },
          { mine: true, w: 12, head: false },
        ].map((b, i) => (
          <div key={i} className={b.mine ? "flex flex-row-reverse" : "flex gap-2"}>
            {!b.mine && (b.head ? <Skeleton className="mt-5 size-9 rounded-full" /> : <span className="w-9" />)}
            <div className={b.mine ? "flex flex-col items-end gap-1.5" : "flex flex-col gap-1.5"}>
              {b.head && <Skeleton className="h-3 w-24" />}
              <Skeleton className={b.mine ? "h-10 rounded-[1.15rem] rounded-tr-md" : "h-10 rounded-[1.15rem] rounded-tl-md"} style={{ width: `min(${b.w}rem, 70vw)` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-border p-3">
        <Skeleton className="h-14 w-full rounded-[1.6rem]" />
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
