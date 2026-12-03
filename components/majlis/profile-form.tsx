"use client";

import * as React from "react";
import Link from "next/link";
import { EyeIcon, EyeOffIcon, PlusIcon, XIcon } from "lucide-react";
import type { ProfileForm as ProfileData } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/* Edit your Majlis profile (My account → Profile). Private hides you from the
 * directory and from other members' view of your profile. */

const input = "h-11 rounded-md border border-input bg-background px-3 text-base font-normal";

export function ProfileForm({ initial, accountName, save }: { initial: ProfileData; accountName: string; save: (data: ProfileData) => Promise<string | null> }) {
  const [data, setData] = React.useState(initial);
  const [tag, setTag] = React.useState("");
  const [status, setStatus] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const set = <K extends keyof ProfileData>(key: K, value: ProfileData[K]) => setData((d) => ({ ...d, [key]: value }));
  const addTag = (value = tag) => {
    const t = value.trim().replace(/,+$/, "");
    if (t) setData((d) => (d.interests.some((i) => i.toLowerCase() === t.toLowerCase()) || d.interests.length >= 12 ? d : { ...d, interests: [...d.interests, t.slice(0, 40)] }));
    setTag("");
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const problem = await save(data);
          setStatus(problem ? { kind: "error", text: problem } : { kind: "ok", text: "Saved. Your profile is up to date." });
        });
      }}
    >
      <Card>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-lg font-semibold">Who can see your profile</legend>
          {(["members", "private"] as const).map((v) => (
            <label key={v} className={cn("flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border p-3", data.visibility === v ? "border-primary bg-brand-soft" : "border-border")}>
              <input type="radio" name="visibility" value={v} checked={data.visibility === v} onChange={() => set("visibility", v)} className="mt-1 size-4 accent-[var(--primary)]" />
              <span className="flex flex-col">
                <span className="flex items-center gap-2 text-base font-semibold">
                  {v === "members" ? <EyeIcon className="size-4" aria-hidden="true" /> : <EyeOffIcon className="size-4" aria-hidden="true" />}
                  {v === "members" ? "Members" : "Only me"}
                </span>
                <span className="text-sm text-muted-foreground">{v === "members" ? "You appear in Members, and other members can message you." : "You're hidden from Members. You can still post in spaces and message people."}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            Display name
            <input className={input} value={data.displayName} onChange={(e) => set("displayName", e.target.value)} maxLength={120} placeholder={accountName} />
            <span className="text-sm font-normal text-muted-foreground">Leave blank to use {accountName}.</span>
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            Profession or field
            <input className={input} value={data.field} onChange={(e) => set("field", e.target.value)} maxLength={120} placeholder="e.g. Clinical psychology" />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold sm:col-span-2">
            About you
            <textarea value={data.bio} onChange={(e) => set("bio", e.target.value)} maxLength={1500} rows={5} className="rounded-md border border-input bg-background p-3 text-base font-normal" placeholder="What you do, what brought you here, what you'd love to talk about." />
            <span className="self-end text-xs font-normal text-muted-foreground tabular-nums">{data.bio.length}/1500</span>
          </label>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="interest" className="text-base font-semibold">
              Interests <span className="font-normal text-muted-foreground">(up to 12)</span>
            </label>
            <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-input bg-background p-1.5">
              {data.interests.map((i) => (
                <span key={i} className="inline-flex h-8 items-center gap-1 rounded-full bg-brand-soft pr-1 pl-3 text-sm font-semibold text-accent-foreground">
                  {i}
                  <button type="button" aria-label={`Remove ${i}`} onClick={() => set("interests", data.interests.filter((x) => x !== i))} className="inline-flex size-6 items-center justify-center rounded-full hover:bg-background/60">
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
              <input
                id="interest"
                value={tag}
                onChange={(e) => (e.target.value.endsWith(",") ? addTag(e.target.value) : setTag(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTag();
                  }
                }}
                maxLength={40}
                placeholder={data.interests.length ? "Add another" : "e.g. Seerah, ethics, education"}
                className="h-8 min-w-40 flex-1 bg-transparent px-2 text-base outline-none"
              />
              <Button type="button" size="sm" variant="ghost" onClick={() => addTag()} disabled={!tag.trim()}>
                <PlusIcon aria-hidden="true" /> Add
              </Button>
            </div>
          </div>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            <span>Where you are <span className="font-normal text-muted-foreground">(optional)</span></span>
            <input className={input} value={data.location} onChange={(e) => set("location", e.target.value)} maxLength={120} placeholder="e.g. Manchester, UK" />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold">
            <span>Website <span className="font-normal text-muted-foreground">(optional)</span></span>
            <input className={input} type="url" value={data.website} onChange={(e) => set("website", e.target.value)} maxLength={300} placeholder="https://" />
          </label>
          <label className="flex flex-col gap-1.5 text-base font-semibold sm:col-span-2">
            <span>LinkedIn <span className="font-normal text-muted-foreground">(optional)</span></span>
            <input className={input} type="url" value={data.linkedin} onChange={(e) => set("linkedin", e.target.value)} maxLength={300} placeholder="https://linkedin.com/in/…" />
          </label>
        </div>
      </Card>

      {status && (
        <p role={status.kind === "error" ? "alert" : "status"} className={cn("rounded-md px-3 py-2 text-base", status.kind === "error" ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
          {status.text}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save profile"}
        </Button>
        <Button asChild variant="ghost">
          <Link href="/members">See Members</Link>
        </Button>
      </div>
    </form>
  );
}
