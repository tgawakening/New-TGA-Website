"use client";

import { ChevronsUpDownIcon, EyeIcon } from "lucide-react";
import { viewLabel, type AppView, type ViewLabels } from "@/lib/app/nav";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useActiveView } from "./view-context";

const HINT: Record<AppView, string> = {
  student: "Your own classroom",
  teacher: "Your classes and students",
  sponsor: "The students you sponsor",
  super_admin: "Everything, with full controls",
  manager: "Students, payments and classes",
  community_lead: "Classes and the community",
};

/** Staff only. Lists just the views the server granted; choosing one changes
 * what Today shows, never what the account is allowed to do. */
export function RoleSwitcher({ views, compact = false, labels }: { views: AppView[]; compact?: boolean; labels?: ViewLabels }) {
  const active = useActiveView();
  if (!active) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-card text-left shadow-card transition-colors duration-150 hover:bg-accent data-[state=open]:bg-accent",
          compact ? "px-3 text-sm font-semibold" : "w-full px-3 py-2",
        )}
      >
        <EyeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {compact ? (
          <span>{viewLabel(active.view, labels)}</span>
        ) : (
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm text-muted-foreground">Viewing as</span>
            <span className="truncate text-base font-semibold">{viewLabel(active.view, labels)}</span>
          </span>
        )}
        <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">, change view</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={compact ? "end" : "start"} className={compact ? undefined : "w-[var(--radix-dropdown-menu-trigger-width)]"}>
        <DropdownMenuLabel>Show Today as</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={active.view} onValueChange={(value) => active.switchView(value as AppView)}>
          {views.map((view) => (
            <DropdownMenuRadioItem key={view} value={view}>
              <span className="flex flex-col">
                <span className="font-semibold">{viewLabel(view, labels)}</span>
                <span className="text-sm text-muted-foreground">{HINT[view]}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
