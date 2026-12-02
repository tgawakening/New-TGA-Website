import Link from "next/link";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Illustration, type IllustrationName } from "./illustrations";

/** Illustration, one sentence, at most one primary action. */
export function EmptyState({
  illustration,
  title,
  action,
  className,
  compact = false,
}: {
  illustration: IllustrationName;
  title: string;
  action?: { label: string; href: string };
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 text-center", compact ? "py-4" : "py-8", className)}>
      <Illustration name={illustration} className={compact ? "h-16 w-20" : undefined} />
      <p className="max-w-sm text-base text-muted-foreground">{title}</p>
      {action && (
        <Button asChild variant="secondary" size="sm" className="min-h-11">
          <Link href={action.href}>{action.label}</Link>
        </Button>
      )}
    </div>
  );
}
