import { Skeleton } from "@/components/ui/skeleton";

/* Loading shapes matching each classwork layout box for box. No spinners. */

const card = "flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-card sm:p-6";

function Busy({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      {children}
    </div>
  );
}

export function LiveClassesSkeleton() {
  return (
    <Busy label="Loading your classes…">
      <div className="mb-6 flex flex-col gap-3">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-6 w-80 max-w-full" />
      </div>
      <Skeleton className="mb-6 h-12 w-96 max-w-full rounded-full" />
      <div className={card}>
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-12 w-40" />
        <div className="flex gap-3">
          <Skeleton className="h-12 w-36 rounded-full" />
          <Skeleton className="h-12 w-44 rounded-full" />
        </div>
        <Skeleton className="h-16 w-full" />
      </div>
    </Busy>
  );
}

export function SessionSkeleton() {
  return (
    <Busy label="Loading the class…">
      <div className="mb-5 flex flex-col gap-3">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-6 w-20 rounded-full" />
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-6 w-1/2" />
      </div>
      <div className="mb-5 flex gap-2 border-b border-border pb-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-7 w-24" />
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className={`${card} lg:col-span-2`}>
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-12 w-40 rounded-full" />
        </div>
        <div className={card}>
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </div>
      </div>
    </Busy>
  );
}

export function ReviewQueueSkeleton() {
  return (
    <Busy label="Loading the review queue…">
      <div className="mb-6 flex flex-col gap-3">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-6 w-96 max-w-full" />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${card} ${i === 2 ? "col-span-2 lg:col-span-1" : ""}`}>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-20" />
            <Skeleton className="h-4 w-40" />
          </div>
        ))}
      </div>
      <ul className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <li key={i} className="flex items-center gap-4 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
            </div>
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </li>
        ))}
      </ul>
    </Busy>
  );
}

export function ReviewWorkspaceSkeleton() {
  return (
    <Busy label="Loading the work…">
      <div className={`${card} mb-4`}>
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-2/3" />
        <div className="flex gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-11 w-28 rounded-full" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <Skeleton className="h-[60dvh] rounded-lg" />
        <div className="flex flex-col gap-4">
          <div className={card}>
            <Skeleton className="h-6 w-32" />
            <div className="flex gap-2">
              <Skeleton className="h-11 w-28 rounded-full" />
              <Skeleton className="h-11 w-40 rounded-full" />
            </div>
          </div>
          <div className={card}>
            <div className="grid grid-cols-4 gap-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-20" />
              ))}
            </div>
          </div>
          <div className={card}>
            <Skeleton className="h-16 w-4/5" />
            <Skeleton className="h-24 w-full" />
          </div>
        </div>
      </div>
    </Busy>
  );
}
