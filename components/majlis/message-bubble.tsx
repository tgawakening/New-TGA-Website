"use client";

import * as React from "react";
import { AlertCircleIcon, CheckIcon, Clock3Icon, EllipsisIcon, FileIcon, FlagIcon, MessageSquareReplyIcon, PencilIcon, PinIcon, PinOffIcon, RotateCwIcon, ShieldXIcon, SmilePlusIcon, Trash2Icon } from "lucide-react";
import { REACTION_LABEL, REACTIONS, type MessageView, type ReactionKey } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FileTile } from "@/components/files/file-tile";
import { avatarTone, initials } from "./initials";
import { ReactionBar } from "./reaction-bar";
import { clock, useTimeZone } from "./time";

/* One message. Others' messages sit on the left with their avatar; yours on
 * the right in the brand tint, with the time and delivery state tucked into
 * the bubble's corner. Consecutive messages from the same person are grouped
 * (one name, one avatar). Deleted and removed messages keep their place as a
 * quiet placeholder; moderators can still read the original. */

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold", avatarTone(name), className)}>
      {initials(name)}
    </span>
  );
}

export type BubbleActions = {
  /** Resolves once the server has the reaction (the bar shows it at once). */
  onReact: (key: ReactionKey) => void | Promise<unknown>;
  onReply?: () => void;
  onEdit: (body: string) => Promise<string | null>;
  onDelete: () => void;
  onPin?: (pinned: boolean) => void;
  onReport: () => void;
  onRemove?: () => void;
};

/** A message of yours that the server hasn't confirmed yet (see ConversationView's outbox). */
export const PENDING_PREFIX = "pending:";

export type Delivery = { status: "sending" | "sent" | "failed"; error?: string | null; onRetry?: () => void; onEditFailed?: () => void; onDiscard?: () => void };

function DeliveryMark({ status, fresh }: { status: Delivery["status"]; fresh: boolean }) {
  if (status === "sending") return <Clock3Icon className="size-3.5 motion-safe:animate-[spin_3s_linear_infinite]" aria-label="Sending" />;
  if (status === "failed") return <AlertCircleIcon className="size-3.5" aria-label="Not sent" />;
  // The tick pops in when it lands live; it stays still on page load.
  return <CheckIcon className={cn("size-3.5", fresh && "motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-200")} aria-label="Sent" />;
}

export function MessageBubble({
  message,
  grouped,
  actions,
  readOnly: readOnlyProp = false,
  inThread = false,
  direct = false,
  enter = false,
  delivery,
}: {
  message: MessageView;
  grouped: boolean;
  actions: BubbleActions;
  readOnly?: boolean;
  inThread?: boolean;
  /** A two-person conversation: no names or avatars, as in any messenger. */
  direct?: boolean;
  /** Play the arrival animation (new messages only, never on first load). */
  enter?: boolean;
  /** Your own message's delivery state; confirmed messages are "sent". */
  delivery?: Delivery;
}) {
  const tz = useTimeZone();
  const pending = message.id.startsWith(PENDING_PREFIX);
  const readOnly = readOnlyProp || pending;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(message.body ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();
  // Touch screens: tap a bubble to show its actions, long-press for the menu.
  const [picked, setPicked] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const touch = () => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
  const live = message.state === "ok";
  const mine = message.mine;
  const status = delivery?.status ?? (mine ? "sent" : null);
  const failed = status === "failed";
  const time = clock(message.createdAt, tz);
  const showHead = !grouped && !mine && !direct;

  const meta = (
    <span className={cn("inline-flex items-center gap-1 text-[0.7rem] leading-none tabular-nums select-none", mine ? "text-primary-foreground/75 dark:text-foreground/60" : "text-muted-foreground")}>
      {message.editedAt && <span>edited</span>}
      <time dateTime={message.createdAt}>{time}</time>
      {status && <DeliveryMark status={status} fresh={Boolean(delivery)} />}
    </span>
  );

  const tools = live && !readOnly && !editing && (
    <div className={cn("flex shrink-0 items-center self-center transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100", !picked && !menuOpen && "[@media(hover:none)]:hidden", mine ? "flex-row-reverse" : "flex-row")}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="React" className="hidden size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground [@media(hover:hover)]:inline-flex">
            <SmilePlusIcon className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={mine ? "end" : "start"} className="flex gap-1 rounded-full p-1.5">
          {(Object.keys(REACTIONS) as ReactionKey[]).map((key) => (
            <DropdownMenuItem key={key} onSelect={() => actions.onReact(key)} aria-label={REACTION_LABEL[key]} className="size-10 justify-center rounded-full p-0 text-xl transition-transform hover:scale-110">
              {REACTIONS[key]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.onReply && !inThread && (
        <button type="button" onClick={actions.onReply} aria-label="Reply in thread" className="hidden size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground [@media(hover:hover)]:inline-flex">
          <MessageSquareReplyIcon className="size-4" aria-hidden="true" />
        </button>
      )}
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) setPicked(false);
        }}
      >
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More actions for ${message.author.name}'s message`} className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground">
            <EllipsisIcon className="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={mine ? "end" : "start"}>
          <div role="group" aria-label="React" className="flex justify-between gap-1 px-1 pb-1.5">
            {(Object.keys(REACTIONS) as ReactionKey[]).map((key) => (
              <DropdownMenuItem key={key} onSelect={() => actions.onReact(key)} aria-label={REACTION_LABEL[key]} className="size-10 min-h-10 justify-center p-0 text-xl">
                {REACTIONS[key]}
              </DropdownMenuItem>
            ))}
          </div>
          <DropdownMenuSeparator className="mt-0" />
          {actions.onReply && !inThread && (
            <DropdownMenuItem onSelect={actions.onReply}>
              <MessageSquareReplyIcon /> Reply in thread
            </DropdownMenuItem>
          )}
          {mine && (
            <DropdownMenuItem
              onSelect={() => {
                setDraft(message.body ?? "");
                setEditing(true);
              }}
            >
              <PencilIcon /> Edit
            </DropdownMenuItem>
          )}
          {actions.onPin && !inThread && (
            <DropdownMenuItem onSelect={() => actions.onPin!(!message.pinned)}>
              {message.pinned ? <PinOffIcon /> : <PinIcon />} {message.pinned ? "Unpin" : "Pin to the top"}
            </DropdownMenuItem>
          )}
          {mine && (
            <DropdownMenuItem onSelect={actions.onDelete}>
              <Trash2Icon /> Delete
            </DropdownMenuItem>
          )}
          {!mine && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={actions.onReport} disabled={message.reported}>
                <FlagIcon /> {message.reported ? "Reported" : "Report"}
              </DropdownMenuItem>
            </>
          )}
          {actions.onRemove && !mine && (
            <DropdownMenuItem onSelect={actions.onRemove} className="text-warning">
              <ShieldXIcon /> Remove (moderator)
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <article
      aria-label={`${mine ? "You" : message.author.name}, ${time}${failed ? ", not sent" : status === "sending" ? ", sending" : ""}`}
      className={cn(
        "group flex gap-2",
        mine ? "flex-row-reverse" : "flex-row",
        grouped ? "mt-0.5" : "mt-3.5",
        enter && (mine ? "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:zoom-in-[0.98] motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.16,1,0.3,1)]" : "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300"),
      )}
      data-message-id={message.id}
      aria-busy={status === "sending" || undefined}
    >
      {!mine && !direct && (grouped ? <span className="w-9 shrink-0" aria-hidden="true" /> : <Avatar name={message.author.name} className="mt-5" />)}
      <div className={cn("flex min-w-0 max-w-[min(36rem,82%)] flex-col gap-1", mine ? "items-end" : "items-start")}>
        {showHead && (
          <div className="flex flex-wrap items-center gap-x-2 px-1">
            <span className="text-[0.8rem] font-semibold">{message.author.name}</span>
            {message.author.badge && (
              <Badge tone={message.author.badge === "Team" ? "gold" : "brand"} className="px-1.5 py-0 text-[0.7rem]">
                {message.author.badge}
              </Badge>
            )}
          </div>
        )}
        <div className={cn("flex max-w-full items-end gap-0.5", mine ? "flex-row-reverse" : "flex-row")}>
          {editing ? (
            <form
              className="flex w-[min(32rem,75vw)] flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                startSaving(async () => {
                  const problem = await actions.onEdit(draft);
                  if (problem) setError(problem);
                  else {
                    setError(null);
                    setEditing(false);
                  }
                });
              }}
            >
              <label className="sr-only" htmlFor={`edit-${message.id}`}>
                Edit your message
              </label>
              <textarea
                id={`edit-${message.id}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
                rows={3}
                maxLength={4000}
                autoFocus
                className="rounded-xl border border-input bg-background p-3 text-base outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
              />
              {error && (
                <p role="alert" className="text-sm text-warning">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={saving || !draft.trim()}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          ) : live ? (
            message.body ? (
              <div
                onClick={() => live && !readOnly && touch() && setPicked((p) => !p)}
                onContextMenu={(e) => {
                  if (!live || readOnly || !touch()) return;
                  e.preventDefault();
                  setMenuOpen(true);
                }}
                className={cn(
                  "flow-root min-w-0 rounded-[1.15rem] px-3.5 pt-2 pb-1.5 text-[0.95rem] leading-relaxed shadow-[0_1px_1px_oklch(0_0_0/0.04)] transition-[background-color,box-shadow,opacity] duration-300",
                  mine ? "bg-primary text-primary-foreground dark:bg-[color-mix(in_oklab,var(--primary)_30%,var(--card))] dark:text-foreground" : "border border-border bg-card text-card-foreground",
                  !grouped && (mine ? "rounded-tr-md" : "rounded-tl-md"),
                  status === "sending" && "opacity-80",
                  failed && "opacity-90 ring-2 ring-warning/50",
                )}
              >
                <span className="break-words whitespace-pre-wrap">{message.body}</span>
                <span className="float-right mt-[0.4rem] ml-3 flex h-4 items-end">{meta}</span>
              </div>
            ) : (
              <span className="px-1">{meta}</span>
            )
          ) : (
            <div className="flex flex-col gap-1 rounded-[1.15rem] border border-dashed border-border px-3.5 py-2 text-sm text-muted-foreground italic">
              {message.state === "removed" ? "This message was removed by a moderator." : "This message was deleted."}
              {message.moderatorBody && (
                <span className="text-xs not-italic">
                  <span className="font-semibold">Moderator view:</span> {message.moderatorBody}
                </span>
              )}
            </div>
          )}
          {tools}
        </div>
        {live && message.attachments.length > 0 && (
          <ul className={cn("grid w-[min(24rem,75vw)] gap-2", mine && "justify-items-end", status === "sending" && "opacity-80")}>
            {message.attachments.map((f) => (
              <li key={f.id} className="w-full">
                {pending ? (
                  <span className="flex h-12 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm">
                    <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{f.filename}</span>
                  </span>
                ) : (
                  <FileTile id={f.id} title={f.filename} filename={f.filename} contentType={f.contentType} sizeBytes={f.sizeBytes} />
                )}
              </li>
            ))}
          </ul>
        )}
        {live && !pending && <ReactionBar reactions={message.reactions} onToggle={actions.onReact} disabled={readOnly} compact={!message.reactions.length} />}
        {live && !inThread && message.replyCount > 0 && actions.onReply && (
          <button type="button" onClick={actions.onReply} className="flex min-h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[0.8rem] font-semibold text-primary shadow-card transition-colors hover:bg-accent">
            <MessageSquareReplyIcon className="size-3.5" aria-hidden="true" />
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
          </button>
        )}
        {failed && delivery && (
          <div role="alert" className="flex flex-wrap items-center justify-end gap-y-0.5 text-[0.8rem] text-warning motion-safe:animate-in motion-safe:fade-in-0">
            <span className="px-1 font-medium">{delivery.error || "Not sent."}</span>
            {delivery.onRetry && (
              <button type="button" onClick={delivery.onRetry} className="inline-flex min-h-8 items-center gap-1 rounded-full px-1.5 font-semibold hover:bg-warning-soft">
                <RotateCwIcon className="size-3.5" aria-hidden="true" /> Retry
              </button>
            )}
            {delivery.onEditFailed && (
              <button type="button" onClick={delivery.onEditFailed} className="inline-flex min-h-8 items-center rounded-full px-1.5 font-semibold hover:bg-warning-soft">
                Edit
              </button>
            )}
            {delivery.onDiscard && (
              <button type="button" onClick={delivery.onDiscard} className="inline-flex min-h-8 items-center rounded-full px-1.5 font-semibold text-muted-foreground hover:bg-muted">
                Discard
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
