"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/* My account → your name: the same name field the profile page uses, saved to
 * the account itself so it updates everywhere the name appears. */

const input = "h-11 rounded-md border border-input bg-background px-3 text-base font-normal";

export function AccountNameForm({ initial, max, save }: { initial: string; max: number; save: (name: string) => Promise<string | null> }) {
  const router = useRouter();
  const [name, setName] = React.useState(initial);
  const [saved, setSaved] = React.useState(initial);
  const [status, setStatus] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const changed = name.trim() !== saved.trim();

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const problem = await save(name);
          if (problem) {
            setStatus({ kind: "error", text: problem });
            return;
          }
          const clean = name.replace(/\s+/g, " ").trim();
          setName(clean);
          setSaved(clean);
          setStatus({ kind: "ok", text: "Saved. Your name is updated everywhere." });
          router.refresh();
        });
      }}
    >
      <label className="flex flex-col gap-1.5 text-base font-semibold">
        Display name
        <input
          className={input}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setStatus(null);
          }}
          maxLength={max}
          autoComplete="name"
          required
        />
        <span className="text-sm font-normal text-muted-foreground">How your name appears to students and across the app.</span>
      </label>
      {status && (
        <p role={status.kind === "error" ? "alert" : "status"} className={cn("rounded-md px-3 py-2 text-base", status.kind === "error" ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
          {status.text}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending || !changed}>
          {pending ? "Saving…" : "Save name"}
        </Button>
      </div>
    </form>
  );
}
