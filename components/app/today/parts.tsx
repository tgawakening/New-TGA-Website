import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Ar } from "../arabic";

export function TodayHeader({
  date,
  name,
  intro,
  badge,
}: {
  date: string;
  name: string;
  intro: string;
  badge?: React.ReactNode;
}) {
  return (
    <header className="mb-10 flex flex-col gap-4 sm:mb-14">
      <p className="flex flex-wrap items-center gap-3 text-[0.8125rem] font-semibold tracking-[0.12em] text-primary uppercase">
        {date}
        {badge}
      </p>
      <h1 className="font-display text-[2.5rem] leading-[1.04] font-semibold tracking-[-0.02em] text-balance sm:text-[3.5rem]">
        As-salāmu ʿalaykum, {name}
      </h1>
      <Ar className="self-start text-2xl text-muted-foreground sm:text-[1.75rem]">السَّلَامُ عَلَيْكُمْ</Ar>
      <p className="max-w-2xl text-lg text-muted-foreground sm:text-xl">{intro}</p>
    </header>
  );
}

export function SectionTitle({ id, children, action }: { id: string; children: React.ReactNode; action?: { label: string; href: string } }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id={id} className="text-2xl font-semibold tracking-[-0.01em]">
        {children}
      </h2>
      {action && (
        <Link href={action.href} className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-base font-semibold text-primary hover:underline">
          {action.label}
          <ArrowRightIcon className="size-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  href,
  icon,
  emphasis = false,
}: {
  label: string;
  value: number;
  hint: string;
  href?: string | null;
  icon: React.ReactNode;
  emphasis?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-sm font-semibold text-muted-foreground">
        {label}
        <span className={cn("flex size-9 items-center justify-center rounded-full [&_svg]:size-4.5", emphasis ? "bg-warning-soft text-warning" : "bg-brand-soft text-accent-foreground")}>
          {icon}
        </span>
      </span>
      <span className="font-display text-[2.75rem] leading-none font-medium tracking-[-0.02em] tabular-nums">{value.toLocaleString("en-GB")}</span>
      <span className="text-sm text-muted-foreground">{hint}</span>
    </>
  );
  const cls = "flex flex-col gap-1.5 rounded-lg border border-border bg-card p-5 shadow-card";
  return href ? (
    <Link href={href} className={cn(cls, "transition-[border-color,transform] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
