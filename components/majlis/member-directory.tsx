"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SearchIcon, UserRoundPenIcon, XIcon } from "lucide-react";
import type { MemberCardData } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { MemberProfileCard, type MemberActions } from "./member-profile-card";

/* Members: browse and search by name, field or interest. Only profiles their
 * owners made visible to members are here (filtered on the server). */

export type DirectoryProps = {
  members: MemberCardData[];
  fields: string[];
  interests: string[];
  total: number;
  query: { q: string | null; field: string | null; interest: string | null };
  basePath: string;
  hasProfile: boolean;
  actions: MemberActions | null;
};

export function MemberDirectory({ members, fields, interests, total, query, basePath, hasProfile, actions }: DirectoryProps) {
  const router = useRouter();
  const [q, setQ] = React.useState(query.q ?? "");
  const href = (next: Partial<DirectoryProps["query"]>) => {
    const merged = { ...query, ...next };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    const s = params.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const filtered = Boolean(query.q || query.field || query.interest);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Members</h1>
          <p className="text-base text-muted-foreground">
            {total} {total === 1 ? "member has" : "members have"} shared a profile. Find people in your field, or who share your interests.
          </p>
        </div>
        <Button asChild variant="secondary">
          <Link href="/account/profile">
            <UserRoundPenIcon aria-hidden="true" /> {hasProfile ? "Edit your profile" : "Create your profile"}
          </Link>
        </Button>
      </div>

      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(href({ q: q.trim() || null }));
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex items-center gap-2 rounded-full border border-input bg-card px-4 shadow-card focus-within:ring-[3px] focus-within:ring-ring/30">
          <SearchIcon className="size-5 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="member-search" className="sr-only">
            Search members
          </label>
          <input id="member-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, field, interest or place" className="h-12 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="inline-flex size-9 items-center justify-center rounded-full hover:bg-accent">
              <XIcon className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="field-filter" className="text-sm font-semibold text-muted-foreground">
            Field
          </label>
          <select id="field-filter" value={query.field ?? ""} onChange={(e) => router.push(href({ field: e.target.value || null }))} className="h-10 max-w-56 rounded-full border border-input bg-card px-3 text-sm">
            <option value="">All fields</option>
            {fields.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          {interests.slice(0, 10).map((i) => {
            const on = query.interest?.toLowerCase() === i;
            return (
              <Link
                key={i}
                href={href({ interest: on ? null : i })}
                aria-pressed={on}
                className={cn("inline-flex h-10 items-center rounded-full border px-3 text-sm font-semibold capitalize transition-colors duration-150", on ? "border-primary bg-brand-soft text-accent-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent")}
              >
                {i}
              </Link>
            );
          })}
          {filtered && (
            <Link href={basePath} className="inline-flex h-10 items-center px-2 text-sm font-semibold text-primary hover:underline">
              Clear filters
            </Link>
          )}
        </div>
      </form>

      {members.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {members.map((m) => (
            <li key={m.userId}>
              <MemberProfileCard member={m} actions={actions} directoryPath={basePath} />
            </li>
          ))}
        </ul>
      ) : filtered ? (
        <EmptyState illustration="search" title="No members match that search. Try a different field or interest." action={{ label: "Show everyone", href: basePath }} />
      ) : (
        <EmptyState illustration="people" title="No one has shared a profile yet. Yours could be the first." action={{ label: "Create your profile", href: "/account/profile" }} />
      )}
    </div>
  );
}
