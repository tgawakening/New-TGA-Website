"use client";

import * as React from "react";
import { FlagIcon } from "lucide-react";
import { REPORT_REASON_LABEL, ReportReason, type ReportReason as Reason } from "@/lib/majlis/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/* Report a message to the moderators. The reporter stays private: the author
 * is never told who reported them. */

export function ReportDialog({ open, onOpenChange, author, onSubmit }: { open: boolean; onOpenChange: (open: boolean) => void; author: string; onSubmit: (reason: Reason, note: string) => Promise<string | null> }) {
  const [reason, setReason] = React.useState<Reason | null>(null);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (!open) {
      setReason(null);
      setNote("");
      setError(null);
      setDone(false);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {done ? (
          <div className="flex flex-col gap-3">
            <DialogTitle>Thank you for telling us</DialogTitle>
            <DialogDescription className="text-base">A moderator will look at this message. {author} won’t be told who reported it.</DialogDescription>
            <Button className="self-end" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!reason) return setError("Choose a reason.");
              startTransition(async () => {
                const problem = await onSubmit(reason, note);
                if (problem) setError(problem);
                else setDone(true);
              });
            }}
          >
            <div className="flex flex-col gap-1 pr-10">
              <DialogTitle className="flex items-center gap-2">
                <FlagIcon className="size-5 text-warning" aria-hidden="true" /> Report this message
              </DialogTitle>
              <DialogDescription className="text-base">What’s wrong with {author}’s message? Moderators read every report.</DialogDescription>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Reason</legend>
              {ReportReason.options.map((key) => (
                <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 has-[:checked]:border-primary has-[:checked]:bg-brand-soft">
                  <input type="radio" name="reason" value={key} checked={reason === key} onChange={() => setReason(key)} className="size-4 accent-[var(--primary)]" />
                  <span className="text-base">{REPORT_REASON_LABEL[key]}</span>
                </label>
              ))}
            </fieldset>
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              <span>Anything else the moderators should know? <span className="font-normal text-muted-foreground">(optional)</span></span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} className="rounded-md border border-input bg-background p-3 text-base font-normal" />
            </label>
            {error && (
              <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !reason}>
                {pending ? "Sending…" : "Send report"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
