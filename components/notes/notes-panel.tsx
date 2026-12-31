"use client";

import * as React from "react";
import { CheckIcon, CloudOffIcon, DownloadIcon, LoaderCircleIcon, PaperclipIcon, SendIcon, Trash2Icon, XIcon } from "lucide-react";
import type { TaskLink } from "@/lib/classwork/live-classes";
import { isEmptyDoc } from "@/lib/notes/doc";
import type { NoteFile, StudentNote } from "@/lib/notes/notes";
import type { NoteSync, SyncState } from "@/lib/notes/sync";
import { jsonBody, noteRequest, noteUrl } from "@/lib/notes/transport";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FileTile } from "@/components/files/file-tile";
import { NOTE_SOURCE, PreviewSourceProvider, type PreviewSource } from "@/components/files/preview-source";
import { DirectUpload } from "@/components/sirah/uploads/direct-upload";
import { NoteContent } from "./note-content";
import type { PlayerSlot } from "./player-control";

/* The notes panel: saving state, the editor (loaded on first open), and what
 * can be done with the note: hand in, download, files. */

type Editor = typeof import("./notes-editor").NotesEditor;
const OFFLINE = "This needs an internet connection. Your notes are kept on this device.";
/** How long to wait for the saved note before showing the one the page came with. */
const REFRESH_WAIT_MS = 3000;

export function NotesPanel({
  open,
  onClose,
  sync,
  state,
  slot,
  playable,
  scopeId,
  files,
  onFiles,
  task,
  onHandedIn,
  fileSource = NOTE_SOURCE,
  sample = false,
}: {
  open: boolean;
  onClose: () => void;
  sync: NoteSync;
  state: SyncState;
  slot: PlayerSlot;
  playable: boolean;
  scopeId: string;
  files: NoteFile[];
  onFiles: (note: StudentNote | null) => void;
  task: TaskLink | null;
  onHandedIn: (taskId: string) => void;
  fileSource?: PreviewSource;
  /** The design preview: nothing is uploaded, downloaded or handed in. */
  sample?: boolean;
}) {
  const [editor, setEditor] = React.useState<{ Editor: Editor } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [notice, setNotice] = React.useState<{ text: string; tone: "info" | "error" | "success" } | null>(null);
  const [busy, setBusy] = React.useState<"hand-in" | "pdf" | "files" | null>(null);
  const [view, setView] = React.useState<"notes" | "files" | "confirm">("notes");
  const empty = isEmptyDoc(state.doc);

  const load = React.useCallback(() => {
    setFailed(false);
    const fresh = Promise.race([sync.refresh(), new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS))]);
    Promise.all([import("./notes-editor"), fresh]).then(
      ([m]) => setEditor({ Editor: m.NotesEditor }),
      () => setFailed(true),
    );
  }, [sync]);
  React.useEffect(load, [load]);
  // Coming back to an open panel: another device may have been used since.
  const was = React.useRef(true);
  React.useEffect(() => {
    if (open && !was.current) void sync.refresh();
    was.current = open;
  }, [open, sync]);
  React.useEffect(() => {
    if (notice?.tone !== "success" && notice?.tone !== "info") return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const getTime = async () => {
    const time = (await slot.get()?.time()) ?? null;
    if (time === null) setNotice({ text: "Play the recording first, then add a timestamp.", tone: "info" });
    return time;
  };
  /** Everything saved, or the reason it is not. */
  const saveFirst = async () => {
    if (await sync.flush()) return true;
    if (!sync.getState().conflict) setNotice({ text: sync.getState().message ?? OFFLINE, tone: "error" });
    return false;
  };

  const download = async () => {
    setBusy("pdf");
    setNotice(null);
    try {
      if (!(await saveFirst())) return;
      if (sample) return setNotice({ text: "Design preview: no PDF is made.", tone: "info" });
      const response = await fetch(noteUrl(scopeId, "/pdf"), { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "The PDF could not be made. Please try again.");
      const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1];
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name ? decodeURIComponent(name) : "Class notes.pdf";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setNotice({ text: error instanceof TypeError || !(error instanceof Error) ? OFFLINE : error.message, tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const handIn = async () => {
    if (!task) return;
    setBusy("hand-in");
    setNotice(null);
    try {
      if (!(await saveFirst())) return;
      const { status, body } = sample ? { status: 200, body: null } : await noteRequest(noteUrl(scopeId, "/hand-in"), jsonBody("POST", { taskId: task.id, base: sync.version }));
      if (status === 409) {
        void sync.refresh();
        return setNotice({ text: "Your notes were changed on another device. Check them, then hand in again.", tone: "error" });
      }
      if (status !== 200) return setNotice({ text: body?.error ?? "Your notes could not be handed in. Please try again.", tone: "error" });
      onHandedIn(task.id);
      setNotice({ text: "Handed in. Your teacher can see your notes as a PDF.", tone: "success" });
    } catch {
      // The request may have arrived even though its answer did not.
      setNotice({ text: "We could not confirm this was handed in. Check your connection, then check the task on this page before trying again.", tone: "error" });
    } finally {
      setBusy(null);
      setView("notes");
    }
  };

  const changeFiles = async (add: string[], remove: string[]) => {
    setBusy("files");
    setNotice(null);
    try {
      const { status, body } = await noteRequest(noteUrl(scopeId, "/files"), jsonBody("POST", { add, remove }));
      if (status !== 200 || !body) return setNotice({ text: body?.error ?? "Your files could not be saved. Please try again.", tone: "error" });
      onFiles(body.note ?? null);
      return true;
    } catch {
      setNotice({ text: "Your files could not be saved. Check your internet connection.", tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const again = task && task.chip !== "not_started";
  return (
    <section
      id="your-notes"
      aria-label="My notes"
      hidden={!open}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (view === "notes") onClose();
        else setView("notes");
      }}
      className={cn(
        "min-h-0 flex-1 flex-col overflow-hidden bg-card text-card-foreground lg:sticky lg:top-4 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:h-[calc(100dvh-2rem)] lg:rounded-xl lg:border lg:border-border lg:shadow-card",
        open && "flex",
      )}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-border py-1 pr-1.5 pl-4 lg:py-2 lg:pr-2.5">
        <h2 className="text-lg font-semibold">My notes</h2>
        <SaveStatus state={state} />
        <Button variant="ghost" size="icon" className="ml-auto" onClick={onClose} aria-label="Close notes" title="Close notes">
          <XIcon aria-hidden="true" className="size-5" />
        </Button>
      </header>

      {state.conflict ? (
        <Conflict state={state} onChoose={(choice) => sync.resolve(choice)} />
      ) : editor ? (
        <div className={cn("flex min-h-0 flex-1 flex-col", view !== "notes" && "hidden")}>
          <editor.Editor doc={state.doc} revision={state.revision} onChange={(doc) => sync.change(doc)} onSeek={(seconds) => slot.get()?.seek(seconds)} getTime={getTime} timestamps={playable} autoFocus={window.matchMedia("(pointer: fine)").matches} />
        </div>
      ) : failed ? (
        <div className="flex flex-1 flex-col items-start gap-4 overflow-y-auto p-4">
          <p role="alert" className="text-base">The editor could not be opened. Check your internet connection and try again. If that does not help, reload the page.</p>
          <Button onClick={load}>Try again</Button>
          {!empty && <NoteContent doc={state.doc} className="text-lg" />}
        </div>
      ) : (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 text-base text-muted-foreground">
          <LoaderCircleIcon className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Opening your notes…
        </div>
      )}

      {editor && !state.conflict && view === "files" && (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
          <h3 className="text-lg font-semibold">Photos and files</h3>
          {files.length > 0 ? (
            <PreviewSourceProvider value={fileSource}>
              <ul className="flex flex-col gap-3" aria-label="Your note files">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center gap-1">
                    <div className="min-w-0 flex-1">
                      <FileTile id={f.id} title={f.fileName} filename={f.fileName} contentType={f.contentType} sizeBytes={f.sizeBytes} />
                    </div>
                    <RemoveFile name={f.fileName} disabled={busy === "files" || sample} onRemove={() => void changeFiles([], [f.id])} />
                  </li>
                ))}
              </ul>
            </PreviewSourceProvider>
          ) : (
            <p className="text-base text-muted-foreground">Add a photo of your notebook, a PDF or a document. Up to 10 files for each class.</p>
          )}
          {!sample && <AddFiles scopeId={scopeId} busy={busy === "files"} onAdd={(tokens) => changeFiles(tokens, [])} />}
          <Button variant="secondary" className="self-start" onClick={() => setView("notes")}>
            Back to my notes
          </Button>
        </div>
      )}

      {view === "confirm" && task && !state.conflict && (
        <div role="group" aria-labelledby="hand-in-title" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <h3 id="hand-in-title" className="text-xl font-semibold text-balance">{again ? "Hand in your notes again?" : "Hand in your notes?"}</h3>
          <p className="text-base">
            Your teacher will get these notes as a PDF for <span className="font-semibold">{task.title}</span>. You can keep writing here afterwards.
          </p>
          {again && <p className="text-base text-muted-foreground">The PDF is added to what you have already handed in.</p>}
          {files.length > 0 && <p className="text-base text-muted-foreground">Only your written notes are handed in, not your {files.length === 1 ? "file" : "files"}.</p>}
          <div className="flex flex-wrap gap-3">
            <Button autoFocus disabled={busy !== null} onClick={() => void handIn()}>
              <SendIcon aria-hidden="true" /> {busy === "hand-in" ? "Handing in…" : "Yes, hand in"}
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => setView("notes")}>
              Not yet
            </Button>
          </div>
        </div>
      )}

      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={cn("shrink-0 px-4 py-2.5 text-base", notice.tone === "error" ? "bg-warning-soft text-warning" : notice.tone === "success" ? "bg-success-soft text-success" : "bg-brand-soft text-accent-foreground")}>
          {notice.text}
        </p>
      )}

      {editor && !state.conflict && view !== "confirm" && (
        <footer className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-t border-border px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] group-data-keyboard/ws:hidden lg:px-3">
          {task &&
            (task.maySubmit ? (
              <Button size="sm" className="h-11 lg:h-10" disabled={empty || busy !== null} onClick={() => setView("confirm")}>
                <SendIcon aria-hidden="true" /> {again ? "Hand in again" : "Hand in my notes"}
              </Button>
            ) : (
              <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-success">
                <CheckIcon className="size-4" aria-hidden="true" /> {task.chip === "reviewed" ? "Handed in and reviewed" : "Handed in, with your teacher"}
              </span>
            ))}
          <Button variant="ghost" size="sm" className="h-11 px-3 lg:h-10" disabled={empty || busy !== null} onClick={() => void download()} aria-label="Download as PDF">
            <DownloadIcon aria-hidden="true" /> {busy === "pdf" ? "Making PDF…" : "PDF"}
          </Button>
          <Button variant="ghost" size="sm" className="h-11 px-3 lg:h-10" aria-pressed={view === "files"} onClick={() => setView(view === "files" ? "notes" : "files")}>
            <PaperclipIcon aria-hidden="true" /> Files{files.length ? ` (${files.length})` : ""}
          </Button>
        </footer>
      )}
    </section>
  );
}

function SaveStatus({ state }: { state: SyncState }) {
  const { status } = state;
  return (
    <span role="status" data-save-status={status} className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm", status === "unsaved" ? "font-semibold text-warning" : "text-muted-foreground")}>
      {status === "saving" && (
        <>
          <LoaderCircleIcon className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Saving…
        </>
      )}
      {status === "saved" && (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-success" aria-hidden="true" /> Saved
        </>
      )}
      {status === "unsaved" && (
        <>
          <CloudOffIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {state.kept ? "Not saved, kept on this device" : "Not saved. Keep this page open"}
            {state.message ? `. ${state.message}` : ""}
          </span>
        </>
      )}
    </span>
  );
}

/** The note was changed on another device or tab. Nothing is dropped until the student says so. */
function Conflict({ state, onChoose }: { state: SyncState; onChoose: (choice: "mine" | "theirs" | "both") => void }) {
  return (
    <div role="group" aria-labelledby="conflict-title" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
      <h3 id="conflict-title" className="text-xl font-semibold text-balance">Your notes were also changed somewhere else</h3>
      <p className="text-base text-muted-foreground">Another device or tab saved a newer version. Which do you want to keep?</p>
      <div className="flex flex-col gap-2">
        <Button onClick={() => onChoose("both")}>Keep both, one after the other</Button>
        <Button variant="secondary" onClick={() => onChoose("theirs")}>Use the newer version</Button>
        <Button variant="secondary" onClick={() => onChoose("mine")}>Use what is on this device</Button>
      </div>
      {[{ title: "Newer version", doc: state.conflict!.doc }, { title: "On this device", doc: state.doc }].map((v) => (
        <div key={v.title} className="flex flex-col gap-1.5">
          <h4 className="text-sm font-semibold">{v.title}</h4>
          <NoteContent doc={v.doc} className="max-h-72 overflow-y-auto rounded-md bg-muted p-3 text-base" />
        </div>
      ))}
    </div>
  );
}

function RemoveFile({ name, disabled, onRemove }: { name: string; disabled: boolean; onRemove: () => void }) {
  const [sure, setSure] = React.useState(false);
  if (sure)
    return (
      <span className="flex shrink-0 flex-col gap-1">
        <Button size="sm" variant="secondary" disabled={disabled} onClick={onRemove} aria-label={`Remove ${name}`}>
          Remove
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setSure(false)} aria-label={`Keep ${name}`}>
          Keep
        </Button>
      </span>
    );
  return (
    <Button size="icon" variant="ghost" disabled={disabled} onClick={() => setSure(true)} aria-label={`Remove ${name}`}>
      <Trash2Icon aria-hidden="true" />
    </Button>
  );
}

function AddFiles({ scopeId, busy, onAdd }: { scopeId: string; busy: boolean; onAdd: (tokens: string[]) => Promise<boolean | void> }) {
  const [round, setRound] = React.useState(0);
  const [chosen, setChosen] = React.useState(false);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const tokens = new FormData(event.currentTarget).getAll("noteFileToken").filter((t): t is string => typeof t === "string");
        if (tokens.length) void onAdd(tokens).then((ok) => ok && setRound((n) => n + 1));
      }}
    >
      <DirectUpload key={round} purpose="note" scope={scopeId} name="noteFileToken" multiple onChosenChange={setChosen} />
      {chosen && (
        <Button type="submit" className="self-start" disabled={busy}>
          {busy ? "Saving…" : "Save files to my notes"}
        </Button>
      )}
    </form>
  );
}
