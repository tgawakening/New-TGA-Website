"use client";

import * as React from "react";
import { CameraIcon, LockIcon, NotebookTextIcon, PencilIcon, SaveIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import type { StudentNote } from "@/lib/notes/notes";
import { clearNoteDraft, noteDraftKey, noteDraftOnLoad, readNoteDraft, saveKeepingDraft, writeNoteDraft, type NoteDraft } from "@/lib/notes/draft";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FileTile } from "@/components/files/file-tile";
import { NOTE_SOURCE, PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";
import { DirectUpload } from "@/components/sirah/uploads/direct-upload";

/* "Your notes" on the class page: the student writes and/or uploads their own
 * notes for this class, edits them later, and opens the files in the shared
 * viewer. Everything shown is the student's own note, already filtered on the
 * server (lib/notes/policy); teachers read it in Review, read-only.
 *
 * Typed text is kept on the device until it is saved (lib/notes/draft). */

export type SaveNoteState = { error?: string; savedAt?: string; note?: StudentNote | null };

export function ClassNotes({
  userId,
  sessionId,
  note: initial,
  save,
  timeZone,
  fileSource = NOTE_SOURCE,
  uploadEnabled = true,
  defaultEditing,
}: {
  /** The signed-in student: drafts on a shared device stay apart. */
  userId: string;
  sessionId: string;
  note: StudentNote | null;
  save: (state: SaveNoteState, form: FormData) => Promise<SaveNoteState>;
  timeZone?: string;
  fileSource?: PreviewSource;
  /** False on the design preview: shows the upload area without uploading. */
  uploadEnabled?: boolean;
  defaultEditing?: boolean;
}) {
  const draftKey = noteDraftKey(userId, sessionId);
  const [state, action, pending] = React.useActionState((previous: SaveNoteState, form: FormData) => saveKeepingDraft(draftKey, save, previous, form), {});
  const [note, setNote] = React.useState(initial);
  const [editing, setEditing] = React.useState(defaultEditing ?? !initial);
  const [removing, setRemoving] = React.useState<string[]>([]);
  /** Unsaved text and the saved version it was started from; null = as saved. */
  const [typed, setTyped] = React.useState<NoteDraft | null>(null);
  const [restored, setRestored] = React.useState(false);
  /** A draft older than the saved note: the student chooses. */
  const [older, setOlder] = React.useState<NoteDraft | null>(null);
  const [cancelled, setCancelled] = React.useState<SaveNoteState | null>(null);
  const [uploadRound, setUploadRound] = React.useState(0);
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const body = typed?.body ?? note?.body ?? "";
  const base = typed?.base ?? note?.updatedAt ?? "";
  const error = state === cancelled ? undefined : state.error;

  React.useEffect(() => setNote(initial), [initial]);
  // Once, on load: localStorage only exists in the browser.
  React.useEffect(() => {
    const draft = readNoteDraft(draftKey);
    const next = noteDraftOnLoad(draft, initial);
    if (draft && next === "restore") {
      setTyped(draft);
      setRestored(true);
      setEditing(true);
    } else if (draft && next === "choose") {
      setOlder(draft);
      setEditing(false);
    } else {
      if (draft) clearNoteDraft(draftKey);
      // Text typed into a new note before the page finished loading.
      const early = initial ? "" : (textarea.current?.value ?? "");
      if (early) {
        setTyped({ body: early, base: "" });
        writeNoteDraft(draftKey, { body: early, base: "" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a later refresh must not restore again over what is being typed
  }, []);
  React.useEffect(() => {
    if (!state.savedAt) return;
    setNote(state.note ?? null);
    setEditing(!state.note);
    setRemoving([]);
    setTyped(null);
    setRestored(false);
    setUploadRound((n) => n + 1);
  }, [state]);

  const type = (value: string) => {
    if (value === (note?.body ?? "") && base === (note?.updatedAt ?? "")) {
      setTyped(null);
      clearNoteDraft(draftKey);
      return;
    }
    const draft = { body: value, base };
    setTyped(draft);
    writeNoteDraft(draftKey, draft);
  };
  const cancel = () => {
    clearNoteDraft(draftKey);
    setTyped(null);
    setRestored(false);
    setRemoving([]);
    setCancelled(state);
    setEditing(!note);
  };
  const takeOlder = (draft: NoteDraft) => {
    const next = { body: draft.body, base: note?.updatedAt ?? "" };
    writeNoteDraft(draftKey, next);
    setTyped(next);
    setRestored(true);
    setOlder(null);
    setEditing(true);
  };
  const dropOlder = () => {
    clearNoteDraft(draftKey);
    setOlder(null);
    setEditing(!note);
  };

  const saved = note ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }).format(new Date(note.updatedAt)) : null;
  const toggle = (id: string) => setRemoving((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  return (
    <section id="your-notes" aria-labelledby="your-notes-title" className="scroll-mt-24">
      <Card className="gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
              <NotebookTextIcon className="size-5" />
            </span>
            <div className="flex flex-col gap-0.5">
              <h2 id="your-notes-title" className="text-2xl font-semibold">
                Your notes
              </h2>
              <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                <LockIcon className="size-3.5" aria-hidden="true" /> Only you and your teachers can see these.
              </p>
            </div>
          </div>
          {note && !editing && !older && (
            <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
              <PencilIcon aria-hidden="true" /> Edit notes
            </Button>
          )}
        </div>

        {state.savedAt && !state.error && !editing && (
          <p role="status" className="rounded-md bg-success-soft px-3 py-2 text-base text-success">
            Your notes are saved.
          </p>
        )}

        {older && (
          <div role="group" aria-labelledby="older-draft-title" className="flex flex-col gap-3 rounded-md bg-warning-soft p-4 text-base">
            <p id="older-draft-title" className="font-semibold text-warning">
              This device has an unsaved draft, but your notes were saved again after you started it. Which do you want to keep?
            </p>
            <div className="max-h-60 overflow-y-auto rounded-md bg-background p-3 leading-relaxed whitespace-pre-wrap">{older.body}</div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={dropOlder}>
                Keep my saved notes
              </Button>
              <Button type="button" variant="secondary" onClick={() => takeOlder(older)}>
                Edit the draft instead
              </Button>
            </div>
          </div>
        )}

        {note && !editing && (
          <div className="flex flex-col gap-4">
            {note.body ? <div className="rounded-md bg-muted p-4 text-base leading-relaxed whitespace-pre-wrap text-pretty">{note.body}</div> : null}
            {note.files.length > 0 && (
              <PreviewSourceProvider value={fileSource}>
                <ul className="grid gap-3 sm:grid-cols-2" aria-label="Your note files">
                  {note.files.map((f) => (
                    <li key={f.id}>
                      <FileTile id={f.id} title={f.fileName} filename={f.fileName} contentType={f.contentType} sizeBytes={f.sizeBytes} />
                    </li>
                  ))}
                </ul>
              </PreviewSourceProvider>
            )}
            {saved && <p className="text-sm text-muted-foreground">Last saved {saved}</p>}
          </div>
        )}

        {editing && (
          <form action={action} className="flex flex-col gap-4" aria-busy={pending}>
            <input type="hidden" name="sessionId" value={sessionId} />
            <input type="hidden" name="base" value={base} />
            <input type="hidden" name="typed" value={typed ? "1" : ""} />
            {!note && <p className="text-base text-muted-foreground">Write what you learned, questions for your teacher, or add a photo of your notebook. You can come back and change them any time.</p>}
            {restored && (
              <p role="status" className="rounded-md bg-brand-soft px-3 py-2 text-base text-accent-foreground">
                Unsaved draft restored. Press Save notes to keep it.
              </p>
            )}
            {error && (
              <p role="alert" className="rounded-md bg-warning-soft px-3 py-2 text-base text-warning">
                {error}
              </p>
            )}
            <label className="flex flex-col gap-1.5 text-base font-semibold">
              Notes <span className="font-normal text-muted-foreground">(optional if you add a file)</span>
              <textarea
                name="body"
                ref={textarea}
                value={body}
                onChange={(event) => type(event.target.value)}
                readOnly={pending}
                maxLength={20000}
                rows={7}
                placeholder="Key points from the class, in your own words…"
                className="rounded-md border border-input bg-background p-3 text-lg font-normal placeholder:text-muted-foreground"
              />
            </label>

            {note && note.files.length > 0 && (
              <fieldset className="flex min-w-0 flex-col gap-2">
                <legend className="mb-1.5 text-base font-semibold">Files in your notes</legend>
                <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {note.files.map((f) => {
                    const off = removing.includes(f.id);
                    return (
                      <li key={f.id} className={cn("flex min-h-14 items-center gap-3 px-4 py-2", off && "bg-muted")}>
                        <span className={cn("min-w-0 flex-1 truncate text-base", off && "text-muted-foreground line-through")}>{f.fileName}</span>
                        {off && <input type="hidden" name="removeFile" value={f.id} />}
                        <Button type="button" variant="ghost" onClick={() => toggle(f.id)} aria-pressed={off} aria-label={off ? `Keep ${f.fileName}` : `Remove ${f.fileName}`}>
                          {off ? <Undo2Icon aria-hidden="true" /> : <Trash2Icon aria-hidden="true" />} {off ? "Keep" : "Remove"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="flex items-center gap-2 text-base font-semibold">
                <CameraIcon className="size-5 text-primary" aria-hidden="true" /> Add a photo, PDF or document
              </span>
              {uploadEnabled ? (
                <DirectUpload key={uploadRound} purpose="note" scope={sessionId} name="noteFileToken" multiple />
              ) : (
                <div className="flex min-h-24 items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border text-base text-muted-foreground">
                  <CameraIcon className="size-5" aria-hidden="true" /> Tap to add a photo, PDF or document
                </div>
              )}
              <span className="text-sm text-muted-foreground">Up to 10 files for each class.</span>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button type="submit" size="lg" disabled={pending}>
                <SaveIcon aria-hidden="true" /> {pending ? "Saving…" : "Save notes"}
              </Button>
              {(note || restored) && (
                <Button
                  type="button"
                  size="lg"
                  variant="ghost"
                  disabled={pending}
                  onClick={cancel}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        )}
      </Card>
    </section>
  );
}
