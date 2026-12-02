import * as React from "react";
import { cn } from "@/lib/utils";

/** A placeholder block. Decorative: the surrounding region carries aria-busy. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden="true" className={cn("animate-pulse rounded-md bg-muted", className)} {...props} />;
}

export { Skeleton };
