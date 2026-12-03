import { HandHeartIcon, HashIcon, MegaphoneIcon, SparklesIcon } from "lucide-react";
import type { SpaceKind } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { initials } from "./initials";

/* The mark beside a conversation: an icon per space, initials for a DM. */

const ICON = { noticeboard: MegaphoneIcon, salam: HandHeartIcon, barakah: SparklesIcon, group: HashIcon } as const;
const TONE: Record<Exclude<SpaceKind, "dm">, string> = {
  noticeboard: "bg-gold-soft text-gold",
  salam: "bg-brand-soft text-accent-foreground",
  barakah: "bg-success-soft text-success",
  group: "bg-muted text-muted-foreground",
};

export function KindIcon({ kind, name, className }: { kind: SpaceKind; name: string; className?: string }) {
  if (kind === "dm") {
    return (
      <span aria-hidden="true" className={cn("flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-accent-foreground", className)}>
        {initials(name)}
      </span>
    );
  }
  const Icon = ICON[kind];
  return (
    <span aria-hidden="true" className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", TONE[kind], className)}>
      <Icon className="size-5" />
    </span>
  );
}
