"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { createGroupAction } from "@/app/(app)/majlis/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/** Create a group by field, interest or class (staff). */
export function NewGroupForm({ cohorts, defaultCohort = "" }: { cohorts: string[]; defaultCohort?: string }) {
  const [state, action, pending] = React.useActionState(createGroupAction, {});
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/majlis" className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-primary hover:underline">
        <ArrowLeftIcon className="size-4" aria-hidden="true" /> The Majlis
      </Link>
      <div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">New group</h1>
        <p className="text-base text-muted-foreground">A space for people who share a field, an interest or a class. Members join it themselves.</p>
      </div>
      <Card>
        <form action={action} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            Name
            <input name="title" required minLength={3} maxLength={80} defaultValue={defaultCohort ? `${defaultCohort} class discussion` : undefined} placeholder="e.g. Clinicians and carers" className="h-11 rounded-md border border-input bg-background px-3 font-normal" />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            <span>What it is for <span className="font-normal text-muted-foreground">(optional)</span></span>
            <textarea name="description" maxLength={500} rows={3} className="rounded-md border border-input bg-background p-3 font-normal" />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            Who can see it
            <select name="cohortId" defaultValue={defaultCohort} className="h-11 rounded-md border border-input bg-background px-3 font-normal">
              <option value="">Every member</option>
              {cohorts.map((c) => (
                <option key={c} value={c}>
                  Only the {c} class (its students and teachers)
                </option>
              ))}
            </select>
          </label>
          {state.error && (
            <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
              {state.error}
            </p>
          )}
          <Button type="submit" disabled={pending} className="self-start">
            {pending ? "Creating…" : "Create group"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
