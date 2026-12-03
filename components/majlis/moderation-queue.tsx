"use client";

import * as React from "react";
import Link from "next/link";
import { BanIcon, CheckIcon, ClockIcon, FlagIcon, MessageSquareXIcon, ShieldCheckIcon, Undo2Icon, VolumeXIcon } from "lucide-react";
import type { QueueData, QueueReport } from "@/lib/majlis/moderation";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/app/empty-state";
import { initials } from "./initials";
import { when } from "./chat-layout";

/* The moderation queue (Super Admin, Manager, Community Lead). Oldest open
 * report first. Each decision is final for that report and is written to the
 * audit log; mutes and bans can be lifted from the report afterwards. */

export type ModerationActions = {
  act: (input: { reportId: string; action: "DISMISS" | "REMOVE_MESSAGE" | "MUTE_USER" | "BAN_USER"; hours?: number; reason?: string }) => Promise<string | null>;
  lift: (principalId: string) => Promise<string | null>;
};

const ACTION_LABEL: Record<string, string> = { DISMISS: "Dismissed", REMOVE_MESSAGE: "Message removed", MUTE_USER: "Author muted", BAN_USER: "Author banned" };

type Confirm = { report: QueueReport; action: "MUTE_USER" | "BAN_USER" } | null;

export function ModerationQueue({ data, actions, now, conversationBase }: { data: QueueData; actions: ModerationActions; now: Date; conversationBase: string }) {
  const conversationHref = (id: string) => `${conversationBase}/${id}`;
  const [tab, setTab] = React.useState<"open" | "recent">("open");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<Confirm>(null);
  const [hours, setHours] = React.useState(24);
  const [reason, setReason] = React.useState("");
  const list = tab === "open" ? data.open : data.recent;

  async function run(report: QueueReport, action: "DISMISS" | "REMOVE_MESSAGE" | "MUTE_USER" | "BAN_USER", extra: { hours?: number; reason?: string } = {}) {
    setBusy(report.id);
    setError(null);
    const problem = await actions.act({ reportId: report.id, action, ...extra });
    setBusy(null);
    if (problem) setError(problem);
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-[3.25rem]">Moderation</h1>
        <p className="text-base text-muted-foreground">Reports from members about messages in the Majlis. Bans and mutes apply to the Majlis only, never to a person’s classes or account.</p>
      </div>

      <dl className="grid grid-cols-3 gap-3">
        {[
          { label: "Waiting", value: data.counts.open, tone: data.counts.open ? "text-warning" : "text-foreground" },
          { label: "Acted on", value: data.counts.actioned, tone: "text-foreground" },
          { label: "Dismissed", value: data.counts.dismissed, tone: "text-foreground" },
        ].map((s) => (
          <div key={s.label} className="rounded-lg border border-border bg-card p-4 shadow-card">
            <dt className="text-sm font-semibold text-muted-foreground">{s.label}</dt>
            <dd className={cn("text-3xl font-semibold tabular-nums", s.tone)}>{s.value}</dd>
          </div>
        ))}
      </dl>

      <div role="tablist" aria-label="Reports" className="flex gap-1 self-start rounded-full border border-border bg-card p-1">
        {(["open", "recent"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn("h-10 rounded-full px-4 text-sm font-semibold transition-colors duration-150", tab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}
          >
            {t === "open" ? `Waiting (${data.open.length})` : "Recently handled"}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-base text-warning">
          {error}
        </p>
      )}

      {list.length ? (
        <ul className="flex flex-col gap-4">
          {list.map((r) => (
            <li key={r.id}>
              <Card className={cn("gap-4", busy === r.id && "opacity-60")} aria-busy={busy === r.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="warning">
                    <FlagIcon aria-hidden="true" /> {r.reasonLabel}
                  </Badge>
                  {r.alsoReported > 0 && <Badge tone="outline">+{r.alsoReported} more {r.alsoReported === 1 ? "report" : "reports"}</Badge>}
                  <span className="text-sm text-muted-foreground">
                    Reported by {r.reporter} · {when(r.createdAt, now)}
                  </span>
                  {r.resolution && (
                    <Badge tone={r.status === "DISMISSED" ? "neutral" : "success"} className="ml-auto">
                      <CheckIcon aria-hidden="true" /> {r.resolution.action ? ACTION_LABEL[r.resolution.action] : r.status === "DISMISSED" ? "Dismissed" : "Handled"} by {r.resolution.by}
                    </Badge>
                  )}
                </div>

                <figure className="flex gap-3 rounded-lg border border-border bg-muted/40 p-3">
                  <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-accent-foreground">
                    {initials(r.author.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <figcaption className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-semibold">{r.author.name}</span>
                      <span className="text-muted-foreground">
                        in{" "}
                        <Link href={conversationHref(r.message.conversationId)} className="font-semibold text-primary hover:underline">
                          {r.message.conversationTitle}
                        </Link>{" "}
                        · {when(r.message.createdAt, now)}
                        {r.message.editedAt ? " · edited" : ""}
                      </span>
                      {r.message.state !== "ok" && <Badge tone="outline">{r.message.state === "removed" ? "Removed" : "Deleted by author"}</Badge>}
                    </figcaption>
                    <blockquote className="mt-1 text-base whitespace-pre-wrap break-words">{r.message.body}</blockquote>
                  </div>
                </figure>

                {r.note && (
                  <p className="text-sm">
                    <span className="font-semibold">Reporter’s note:</span> {r.note}
                  </p>
                )}

                {(r.author.sanction || r.author.priorActions > 0) && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  {r.author.sanction ? (
                    <>
                      <Badge tone="warning">
                        <ClockIcon aria-hidden="true" /> {r.author.sanction}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === r.id}
                        onClick={async () => {
                          setBusy(r.id);
                          const problem = await actions.lift(r.author.principalId);
                          setBusy(null);
                          if (problem) setError(problem);
                        }}
                      >
                        <Undo2Icon aria-hidden="true" /> Lift
                      </Button>
                    </>
                  ) : null}
                  {r.author.priorActions > 0 && (
                    <span>
                      {r.author.priorActions} earlier moderator {r.author.priorActions === 1 ? "action" : "actions"} on this member
                    </span>
                  )}
                </div>
                )}

                {r.status === "OPEN" && (
                  <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                    <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => void run(r, "DISMISS")}>
                      <ShieldCheckIcon aria-hidden="true" /> Dismiss
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy === r.id || r.message.state === "removed"} onClick={() => void run(r, "REMOVE_MESSAGE")}>
                      <MessageSquareXIcon aria-hidden="true" /> Remove message
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => setConfirm({ report: r, action: "MUTE_USER" })}>
                      <VolumeXIcon aria-hidden="true" /> Mute author
                    </Button>
                    <Button size="sm" variant="secondary" className="text-warning" disabled={busy === r.id} onClick={() => setConfirm({ report: r, action: "BAN_USER" })}>
                      <BanIcon aria-hidden="true" /> Ban from the Majlis
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState illustration="shield" title={tab === "open" ? "Nothing waiting. Every report has been handled." : "No reports have been handled yet."} />
      )}

      <Dialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          {confirm && (
            <form
              className="flex flex-col gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const c = confirm;
                setConfirm(null);
                await run(c.report, c.action, { hours: c.action === "MUTE_USER" ? hours : undefined, reason: reason.trim() || undefined });
                setReason("");
              }}
            >
              <div className="flex flex-col gap-1 pr-10">
                <DialogTitle>{confirm.action === "BAN_USER" ? `Ban ${confirm.report.author.name} from the Majlis?` : `Mute ${confirm.report.author.name}?`}</DialogTitle>
                <DialogDescription className="text-base">
                  {confirm.action === "BAN_USER"
                    ? "They lose access to the Majlis and the reported message is removed. Their classes and account are not affected. You can lift a ban later."
                    : "They can still read, but can't post or reply until the mute ends."}
                </DialogDescription>
              </div>
              {confirm.action === "MUTE_USER" && (
                <label className="flex flex-col gap-1.5 text-base font-semibold">
                  For how long
                  <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className="h-11 rounded-md border border-input bg-background px-3 font-normal">
                    <option value={1}>1 hour</option>
                    <option value={24}>24 hours</option>
                    <option value={72}>3 days</option>
                    <option value={168}>1 week</option>
                    <option value={720}>30 days</option>
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1.5 text-base font-semibold">
                <span>Note for the audit log <span className="font-normal text-muted-foreground">(optional)</span></span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} className="rounded-md border border-input bg-background p-3 font-normal" />
              </label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button type="submit">{confirm.action === "BAN_USER" ? "Ban" : "Mute"}</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
