"use client";

import * as React from "react";
import { HandCoinsIcon, LinkIcon, SearchIcon, UnlinkIcon, UserPlusIcon, UserXIcon } from "lucide-react";
import type { SponsorAdminData } from "@/lib/sponsor/admin";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/app/empty-state";
import { initials } from "@/components/majlis/initials";

/* Sponsors (Super Admin and Manager). Give an account the Sponsor role, link
 * it to the students it funds, and end links. Ending keeps the history. */

export type SponsorAdminActions = {
  grant: (email: string) => Promise<string | null>;
  revoke: (userId: string) => Promise<string | null>;
  link: (sponsorUserId: string, studentIds: string[], note: string) => Promise<string | null>;
  end: (linkId: string) => Promise<string | null>;
};

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function SponsorAdmin({ data, actions, initialSponsor = null, initialStudents = [] }: { data: SponsorAdminData; actions: SponsorAdminActions; initialSponsor?: string | null; initialStudents?: string[] }) {
  const [email, setEmail] = React.useState("");
  const [sponsor, setSponsor] = React.useState<string>(initialSponsor ?? data.sponsors[0]?.userId ?? "");
  const [picked, setPicked] = React.useState<Set<string>>(new Set(initialStudents));
  const [search, setSearch] = React.useState("");
  const [note, setNote] = React.useState("");
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = React.useTransition();

  const current = data.sponsors.find((s) => s.userId === sponsor) ?? null;
  const linked = new Set(current?.links.map((l) => l.studentUserId));
  const q = search.trim().toLowerCase();
  const students = data.students.filter((s) => !q || s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q));

  const run = (fn: () => Promise<string | null>, ok: string, after?: () => void) =>
    startTransition(async () => {
      const problem = await fn();
      setMessage(problem ? { kind: "error", text: problem } : { kind: "ok", text: ok });
      if (!problem) after?.();
    });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Sponsors</h1>
        <p className="text-base text-muted-foreground">Sponsors fund students and can follow their progress, read-only. A sponsor sees only the students linked to them here, and only feedback that has been returned to the student.</p>
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={cn("rounded-md px-3 py-2 text-base", message.kind === "error" ? "bg-warning-soft text-warning" : "bg-success-soft text-success")}>
          {message.text}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <UserPlusIcon className="size-5 text-primary" aria-hidden="true" /> Add a sponsor
            </h2>
            <form
              className="flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => actions.grant(email), "Sponsor role given. Now link their students.", () => setEmail(""));
              }}
            >
              <label htmlFor="sponsor-email" className="sr-only">
                Sponsor’s email
              </label>
              <input id="sponsor-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their account email" className="h-11 flex-1 rounded-md border border-input bg-background px-3 text-base" />
              <Button type="submit" disabled={pending}>
                Give Sponsor role
              </Button>
            </form>
            <p className="text-sm text-muted-foreground">They need an account first. The role adds the Sponsor view to their account; nothing else changes.</p>
          </Card>

          <Card className="gap-3">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <HandCoinsIcon className="size-5 text-gold" aria-hidden="true" /> Sponsors ({data.sponsors.length})
            </h2>
            {data.sponsors.length ? (
              <ul className="flex flex-col gap-3">
                {data.sponsors.map((s) => (
                  <li key={s.userId} className={cn("rounded-lg border p-3", s.userId === sponsor ? "border-primary bg-brand-soft/40" : "border-border")}>
                    <div className="flex items-start gap-3">
                      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold-soft text-sm font-semibold text-gold">
                        {initials(s.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <button type="button" onClick={() => setSponsor(s.userId)} className="text-left text-base font-semibold hover:underline">
                          {s.name}
                        </button>
                        <p className="truncate text-sm text-muted-foreground">{s.email}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove the Sponsor role from ${s.name}`}
                        disabled={pending}
                        onClick={() => window.confirm(`Remove the Sponsor role from ${s.name}? Their links will end.`) && run(() => actions.revoke(s.userId), "Sponsor role removed and links ended.")}
                      >
                        <UserXIcon aria-hidden="true" />
                      </Button>
                    </div>
                    {s.links.length ? (
                      <ul className="mt-2 flex flex-col gap-1">
                        {s.links.map((l) => (
                          <li key={l.id} className="flex min-h-11 items-center gap-2 rounded-md bg-background px-2">
                            <span className="min-w-0 flex-1 truncate text-sm">
                              <span className="font-semibold">{l.studentName}</span> <span className="text-muted-foreground">since {dateFmt.format(new Date(l.startedAt))}</span>
                            </span>
                            <Button size="sm" variant="ghost" disabled={pending} onClick={() => window.confirm(`End ${s.name}'s link to ${l.studentName}?`) && run(() => actions.end(l.id), "Link ended.")}>
                              <UnlinkIcon aria-hidden="true" /> End
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">No students linked yet.</p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact illustration="family" title="No sponsors yet. Add one by their account email." />
            )}
          </Card>
        </div>

        <Card className="gap-4 self-start">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <LinkIcon className="size-5 text-primary" aria-hidden="true" /> Link students to a sponsor
          </h2>
          {data.sponsors.length ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => actions.link(sponsor, [...picked], note), `Linked ${picked.size} ${picked.size === 1 ? "student" : "students"}.`, () => {
                  setPicked(new Set());
                  setNote("");
                });
              }}
            >
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                Sponsor
                <select value={sponsor} onChange={(e) => setSponsor(e.target.value)} className="h-11 rounded-md border border-input bg-background px-3 font-normal">
                  {data.sponsors.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.name} ({s.email})
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 text-base font-semibold">
                  Students <span className="font-normal text-muted-foreground">({picked.size} chosen)</span>
                </legend>
                <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3">
                  <SearchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <label htmlFor="student-search" className="sr-only">
                    Search enrolled students
                  </label>
                  <input id="student-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search enrolled students" className="h-11 flex-1 bg-transparent text-base outline-none" />
                </div>
                <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1">
                  {students.map((s) => {
                    const already = linked.has(s.id);
                    return (
                      <li key={s.id}>
                        <label className={cn("flex min-h-12 items-center gap-3 rounded-md px-2", already ? "opacity-60" : "cursor-pointer hover:bg-accent")}>
                          <input
                            type="checkbox"
                            disabled={already || s.id === sponsor}
                            checked={already || picked.has(s.id)}
                            onChange={(e) =>
                              setPicked((p) => {
                                const next = new Set(p);
                                if (e.target.checked) next.add(s.id);
                                else next.delete(s.id);
                                return next;
                              })
                            }
                            className="size-4 accent-[var(--primary)]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-base font-semibold">{s.name}</span>
                            <span className="block truncate text-sm text-muted-foreground">{s.email}</span>
                          </span>
                          {already ? <Badge tone="success">Linked</Badge> : s.sponsored ? <Badge tone="outline">{s.sponsored} sponsor{s.sponsored === 1 ? "" : "s"}</Badge> : null}
                        </label>
                      </li>
                    );
                  })}
                  {!students.length && <li className="px-2 py-3 text-sm text-muted-foreground">No enrolled students match.</li>}
                </ul>
              </fieldset>
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                <span>Note <span className="font-normal text-muted-foreground">(optional, staff only)</span></span>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Full fees for 2026" className="h-11 rounded-md border border-input bg-background px-3 font-normal" />
              </label>
              <Button type="submit" disabled={pending || !picked.size || !sponsor} className="self-start">
                <LinkIcon aria-hidden="true" /> Link {picked.size || ""} {picked.size === 1 ? "student" : "students"}
              </Button>
            </form>
          ) : (
            <p className="text-base text-muted-foreground">Add a sponsor first.</p>
          )}
        </Card>
      </div>

      {data.ended.length > 0 && (
        <Card className="gap-3">
          <h2 className="text-lg font-semibold">Ended links</h2>
          <ul className="flex flex-col divide-y divide-border">
            {data.ended.map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="font-semibold">{l.sponsorName}</span> → {l.studentName}
                </span>
                <span className="text-muted-foreground">
                  {dateFmt.format(new Date(l.startedAt))} to {dateFmt.format(new Date(l.endedAt))}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
