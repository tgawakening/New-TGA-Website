import type { AppView } from "@/lib/app/nav";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/* Loading states that match each Today layout box for box, so content lands
 * without a jump. No spinners. The wrapper announces the wait once. */

const card = "flex flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-card sm:p-6";

function HeaderSkeleton() {
  return (
    <div className="mb-10 flex flex-col gap-4 sm:mb-14">
      <Skeleton className="h-4 w-44" />
      <Skeleton className="h-11 w-full max-w-lg sm:h-14" />
      <Skeleton className="h-7 w-40" />
      <Skeleton className="h-6 w-full max-w-sm" />
    </div>
  );
}

/** The hero's shape on the hero's ground, so the panel never changes colour on arrival. */
export function SessionCardSkeleton({ className }: { className?: string }) {
  const bar = "bg-white/10";
  return (
    <div className={cn("flex flex-col gap-5 rounded-[20px] bg-hero p-7 shadow-lift sm:p-10 lg:p-12", className)}>
      <Skeleton className={cn("h-4 w-44", bar)} />
      <Skeleton className={cn("h-12 w-4/5", bar)} />
      <Skeleton className={cn("h-6 w-3/5", bar)} />
      <Skeleton className={cn("h-12 w-48 rounded-full", bar)} />
    </div>
  );
}

export function SessionRowSkeleton() {
  return (
    <li className="grid grid-cols-[4.5rem_1fr] items-center gap-x-4 gap-y-3 rounded-md border border-border bg-card p-4 sm:grid-cols-[5rem_1fr_auto]">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-4 w-12" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/3" />
      </div>
      <div className="col-span-2 flex items-center justify-between gap-3 border-t border-border pt-3 sm:col-span-1 sm:border-0 sm:pt-0">
        <Skeleton className="h-6 w-20 rounded-full" />
        <Skeleton className="h-11 w-24 rounded-full" />
      </div>
    </li>
  );
}

export function TaskCardSkeleton() {
  return (
    <div className={card}>
      <div className="flex justify-between">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-6 w-24 rounded-full" />
      </div>
      <Skeleton className="h-7 w-full" />
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="mt-2 h-11 w-40 rounded-full" />
    </div>
  );
}

export function CourseCardSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-card">
      <Skeleton className="h-28 rounded-none" />
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <Skeleton className="size-16 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
        <Skeleton className="h-11 w-40 rounded-full" />
      </div>
    </div>
  );
}

function StatSkeleton() {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-5 shadow-card">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="size-9 rounded-full" />
      </div>
      <Skeleton className="h-10 w-20" />
      <Skeleton className="h-4 w-36" />
    </div>
  );
}

function StudentSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
      <SessionCardSkeleton className="lg:col-span-2" />
      <div className={cn(card, "items-center")}>
        <Skeleton className="h-4 w-24 self-start" />
        <Skeleton className="size-33 rounded-full" />
        <Skeleton className="h-6 w-32" />
      </div>
      <TaskCardSkeleton />
      <TaskCardSkeleton />
      <CourseCardSkeleton />
    </div>
  );
}

function TeacherSkeleton() {
  return (
    <>
      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <StatSkeleton />
        <StatSkeleton />
        <StatSkeleton />
      </div>
      <Skeleton className="mb-3 h-7 w-40" />
      <ul className="flex flex-col gap-3">
        <SessionRowSkeleton />
        <SessionRowSkeleton />
      </ul>
    </>
  );
}

function OpsSkeleton() {
  return (
    <>
      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatSkeleton />
        <StatSkeleton />
        <StatSkeleton />
        <StatSkeleton />
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <Skeleton className="mb-3 h-7 w-44" />
          <ul className="flex flex-col gap-3">
            <SessionRowSkeleton />
            <SessionRowSkeleton />
          </ul>
        </div>
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Skeleton className="h-21 rounded-lg" />
          <div className={card}>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3">
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function SponsorTodaySkeleton() {
  return (
    <div className="flex flex-col gap-5">
      {[0, 1].map((i) => (
        <div key={i} className={card}>
          <div className="flex items-center gap-4">
            <Skeleton className="size-12 rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-6 w-32" />
              <Skeleton className="h-4 w-48" />
            </div>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {[0, 1, 2].map((j) => (
              <div key={j} className="flex flex-col gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-3/4" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TodaySkeleton({ view }: { view: AppView }) {
  return (
    <div aria-busy="true" className={view === "student" || view === "sponsor" ? "text-lg" : undefined}>
      <span className="sr-only" role="status">
        Loading your day…
      </span>
      <HeaderSkeleton />
      {view === "student" ? <StudentSkeleton /> : view === "teacher" ? <TeacherSkeleton /> : view === "sponsor" ? <SponsorTodaySkeleton /> : <OpsSkeleton />}
    </div>
  );
}
