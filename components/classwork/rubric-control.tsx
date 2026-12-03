"use client";

import type { RubricLevels } from "@/lib/classwork/status";
import { cn } from "@/lib/utils";

/** 3-4 child-friendly tiers as a radio group. Read-only for the student. */
export function RubricControl({
  levels,
  value,
  onChange,
  readOnly = false,
  busy = false,
}: {
  levels: RubricLevels;
  value: number | null;
  onChange?: (level: number) => void;
  readOnly?: boolean;
  busy?: boolean;
}) {
  const selected = levels.find((l) => l.level === value) ?? null;
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="How did it go?" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {levels.map((level) => {
          const checked = level.level === value;
          return (
            <button
              key={level.level}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={readOnly || busy}
              onClick={() => onChange?.(level.level)}
              className={cn(
                "flex min-h-20 flex-col items-center justify-center gap-1 rounded-lg border p-2 text-center transition-[border-color,background-color,transform] duration-150 ease-out",
                checked ? "border-primary bg-accent text-accent-foreground shadow-card" : "border-border bg-card hover:border-primary/60",
                !readOnly && "active:scale-[0.98]",
                readOnly && !checked && "opacity-55",
              )}
            >
              <span className="text-2xl leading-none" aria-hidden="true">
                {level.emoji}
              </span>
              <span className="text-sm font-semibold">{level.label}</span>
            </button>
          );
        })}
      </div>
      {selected && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{selected.descriptor}</p>}
    </div>
  );
}
