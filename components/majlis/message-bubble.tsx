"use client";

import * as React from "react";
import { EllipsisIcon, FlagIcon, MessageSquareReplyIcon, PencilIcon, PinIcon, PinOffIcon, ShieldXIcon, Trash2Icon } from "lucide-react";
import { REACTION_LABEL, REACTIONS, type MessageView, type ReactionKey } from "@/lib/majlis/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FileTile } from "@/components/files/file-tile";
import { initials } from "./initials";
import { ReactionBar } from "./reaction-bar";

/* One message. Others' messages sit on the left with their initials; yours on
 * the right in the brand tint. Consecutive messages from the same person are
 * grouped (no repeated name). Deleted and removed messages keep their place
 * as a quiet placeholder; moderators can still read the original. */

const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit" });


export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-accent-foreground", className)}>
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

/** A message shown the moment it is sent, before the server has it (see ConversationView.send). */
export const PENDING_PREFIX = "pending:";

export function MessageBubble({ message, grouped, actions, readOnly: readOnlyProp = false, inThread = false }: { message: MessageView; grouped: boolean; actions: BubbleActions; readOnly?: boolean; inThread?: boolean }) {
  const pending = message.id.startsWith(PENDING_PREFIX);
  const readOnly = readOnlyProp || pending;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(message.body ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();
  const live = message.state === "ok";
  const mine = message.mine;

  const menu = live && !readOnly && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`More actions for ${message.author.name}'s message`}
          className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground opacity-70 transition-[opacity,background-color] duration-150 group-hover:opacity-100 hover:bg-accent focus-visible:opacity-100"
        >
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
  );

  return (
    <article
      aria-label={`${message.author.name}, ${timeFmt.format(new Date(message.createdAt))}`}
      className={cn(
        "group flex gap-2.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300",
        mine ? "flex-row-reverse" : "flex-row",
        grouped ? "mt-1" : "mt-4",
        pending && "opacity-70 transition-opacity duration-300",
      )}
      data-message-id={message.id}
      aria-busy={pending || undefined}
    >
      {!mine && (grouped ? <span className="w-9 shrink-0" aria-hidden="true" /> : <Avatar name={message.author.name} />)}
      <div className={cn("flex min-w-0 max-w-[min(36rem,85%)] flex-col gap-1", mine ? "items-end" : "items-start")}>
        {!grouped && (
          <div className={cn("flex flex-wrap items-baseline gap-x-2 px-1", mine && "flex-row-reverse")}>
            <span className="text-sm font-semibold">{mine ? "You" : message.author.name}</span>
            {message.author.badge && (
              <Badge tone={message.author.badge === "Team" ? "gold" : "brand"} className="px-2 py-0 text-xs">
                {message.author.badge}
              </Badge>
            )}
            <time dateTime={message.createdAt} className="text-xs text-muted-foreground tabular-nums">
              {timeFmt.format(new Date(message.createdAt))}
            </time>
          </div>
        )}
        <div className={cn("flex items-start gap-1", mine ? "flex-row-reverse" : "flex-row")}>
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
              <textarea id={`edit-${message.id}`} value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={4000} autoFocus className="rounded-lg border border-input bg-background p-3 text-base" />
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
            <div
              className={cn(
                "rounded-2xl px-3.5 py-2.5 text-base leading-relaxed break-words whitespace-pre-wrap",
                mine ? "rounded-tr-md bg-primary text-primary-foreground" : "rounded-tl-md border border-border bg-card text-card-foreground",
                grouped && (mine ? "rounded-tr-2xl" : "rounded-tl-2xl"),
                !message.body && "hidden",
              )}
            >
              {message.body}
              {message.editedAt && <span className={cn("ml-1.5 text-xs", mine ? "text-primary-foreground/75" : "text-muted-foreground")}>(edited)</span>}
            </div>
          ) : (
            <div className="flex flex-col gap-1 rounded-2xl border border-dashed border-border px-3.5 py-2 text-sm text-muted-foreground italic">
              {message.state === "removed" ? "This message was removed by a moderator." : "This message was deleted."}
              {message.moderatorBody && (
                <span className="text-xs not-italic">
                  <span className="font-semibold">Moderator view:</span> {message.moderatorBody}
                </span>
              )}
            </div>
          )}
          {!editing && menu}
        </div>
        {live && message.attachments.length > 0 && (
          <ul className={cn("grid w-[min(24rem,75vw)] gap-2", mine && "justify-items-end")}>
            {message.attachments.map((f) => (
              <li key={f.id} className="w-full">
                <FileTile id={f.id} title={f.filename} filename={f.filename} contentType={f.contentType} sizeBytes={f.sizeBytes} />
              </li>
            ))}
          </ul>
        )}
        {live && <ReactionBar reactions={message.reactions} onToggle={actions.onReact} disabled={readOnly} compact={!message.reactions.length} />}
        {live && !inThread && message.replyCount > 0 && actions.onReply && (
          <button type="button" onClick={actions.onReply} className="flex min-h-9 items-center gap-1.5 rounded-full px-2 text-sm font-semibold text-primary hover:bg-accent">
            <MessageSquareReplyIcon className="size-4" aria-hidden="true" />
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
          </button>
        )}
      </div>
    </article>
  );
}
