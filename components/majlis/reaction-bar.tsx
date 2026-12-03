"use client";

import * as React from "react";
import { SmilePlusIcon } from "lucide-react";
import { REACTION_LABEL, REACTIONS, type ReactionKey, type ReactionView } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/* The small reaction set under a message: existing reactions as toggles, and
 * an add button with the rest. Counts and "mine" come from the server; a tap
 * shows its effect at once and the server's answer replaces it. */

function toggled(list: ReactionView[], key: ReactionKey): ReactionView[] {
  const hit = list.find((r) => r.key === key);
  if (!hit) return [...list, { key, count: 1, mine: true } as ReactionView];
  const count = hit.count + (hit.mine ? -1 : 1);
  return count > 0 ? list.map((r) => (r.key === key ? { ...r, count, mine: !r.mine } : r)) : list.filter((r) => r.key !== key);
}

export function ReactionBar({ reactions: server, onToggle, disabled = false, compact = false }: { reactions: ReactionView[]; onToggle: (key: ReactionKey) => void | Promise<unknown>; disabled?: boolean; compact?: boolean }) {
  const [reactions, apply] = React.useOptimistic(server, toggled);
  const [, startTransition] = React.useTransition();
  const toggle = (key: ReactionKey) =>
    startTransition(async () => {
      apply(key);
      await onToggle(key);
    });
  const used = new Set(reactions.map((r) => r.key));
  const rest = (Object.keys(REACTIONS) as ReactionKey[]).filter((k) => !used.has(k));
  if (!reactions.length && (disabled || compact)) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {reactions.map((r) => (
        <button
          key={r.key}
          type="button"
          disabled={disabled}
          onClick={() => toggle(r.key)}
          aria-pressed={r.mine}
          aria-label={`${REACTION_LABEL[r.key]}: ${r.count}${r.mine ? ", including you" : ""}`}
          className={cn(
            "inline-flex h-8 min-w-11 items-center justify-center gap-1 rounded-full border px-2.5 text-sm font-semibold tabular-nums transition-[color,background-color,border-color,transform] duration-150 active:scale-95",
            r.mine ? "border-primary/40 bg-brand-soft text-accent-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent",
          )}
        >
          <span aria-hidden="true">{REACTIONS[r.key]}</span>
          {r.count}
        </button>
      ))}
      {!disabled && rest.length > 0 && !compact && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Add a reaction" className="inline-flex size-8 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground">
              <SmilePlusIcon className="size-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="flex gap-1 p-1.5">
            {rest.map((key) => (
              <DropdownMenuItem key={key} onSelect={() => toggle(key)} aria-label={REACTION_LABEL[key]} className="size-10 justify-center text-xl">
                {REACTIONS[key]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
