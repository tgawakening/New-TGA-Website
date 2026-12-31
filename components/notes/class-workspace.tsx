"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2Icon, NotebookPenIcon } from "lucide-react";
import type { TaskLink } from "@/lib/classwork/live-classes";
import { isEmptyDoc } from "@/lib/notes/doc";
import { noteDraftKey } from "@/lib/notes/draft";
import type { StudentNote } from "@/lib/notes/notes";
import { NoteSync, type NoteTransport } from "@/lib/notes/sync";
import { noteTransport } from "@/lib/notes/transport";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/app/status-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PreviewSource } from "@/components/files/preview-source";
import { NotesPanel } from "./notes-panel";
import { createPlayerSlot, PlayerSlotContext, type PlayerSlot } from "./player-control";

/* The body of a class or recording page with the student's notes beside it.
 *
 * Opening notes only changes CSS classes: the recording stays the same element
 * in the same place in the document, so it never reloads or pauses. On a wide
 * screen the notes take the column beside it; on a phone this whole block
 * covers the screen, the recording pinned on top and the notes below, sized to
 * what the keyboard leaves visible. */

export type NotesSetup = {
  userId: string;
  /** The class or standalone recording id. */
  scopeId: string;
  note: StudentNote | null;
  /** The class's "notes" task, when it has one. */
  task: TaskLink | null;
  open?: boolean;
  /** The design preview passes its own. */
  transport?: NoteTransport;
  fileSource?: PreviewSource;
  sample?: boolean;
};

type Notes = { open: () => void; saved: boolean; handedIn: string | null };
const NotesContext = React.createContext<Notes | null>(null);

const WIDE = "(min-width: 64rem)";
const isWide = () => window.matchMedia(WIDE).matches;

export function ClassWorkspace({ setup, video, playable, children, aside }: { setup: NotesSetup | null; video: React.ReactNode; playable: boolean; children: React.ReactNode; aside?: React.ReactNode }) {
  const [slot] = React.useState<PlayerSlot>(createPlayerSlot);
  if (!setup)
    return (
      <PlayerSlotContext.Provider value={slot}>
        <Layout video={video} aside={aside} rest={children} />
      </PlayerSlotContext.Provider>
    );
  return (
    <PlayerSlotContext.Provider value={slot}>
      <WithNotes key={`${setup.userId}:${setup.scopeId}`} setup={setup} slot={slot} video={video} playable={playable} aside={aside}>
        {children}
      </WithNotes>
    </PlayerSlotContext.Provider>
  );
}

function Layout({ rootRef, open = false, playable = true, video, rest, aside, panel }: { rootRef?: React.Ref<HTMLDivElement>; open?: boolean; playable?: boolean; video: React.ReactNode; rest: React.ReactNode; aside?: React.ReactNode; panel?: React.ReactNode }) {
  return (
    <div
      ref={rootRef}
      data-notes-open={open ? "" : undefined}
      className={cn(
        "group/ws grid scroll-mt-4 items-start gap-8",
        open
          ? "max-lg:fixed max-lg:inset-x-0 max-lg:top-[var(--notes-top,0px)] max-lg:flex max-lg:h-[var(--notes-height,100dvh)] max-lg:flex-col max-lg:items-stretch max-lg:gap-0 max-lg:bg-black max-lg:pt-[env(safe-area-inset-top)] landscape:max-lg:flex-row lg:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)] lg:grid-rows-[auto_auto_1fr] lg:gap-x-6"
          : aside
            ? "lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_1fr]"
            : "max-w-4xl grid-cols-[minmax(0,1fr)]",
      )}
    >
      <div className={cn("min-w-0 lg:col-start-1 lg:row-start-1", open && (playable ? "max-lg:shrink-0 landscape:max-lg:w-[46%] landscape:max-lg:self-center" : "max-lg:hidden"))}>{video}</div>
      <div className={cn("flex min-w-0 flex-col gap-8 lg:col-start-1 lg:row-start-2", open && "max-lg:hidden")}>{rest}</div>
      {aside && <div className={cn("self-stretch", open ? "max-lg:hidden lg:col-start-1 lg:row-start-3" : "lg:col-start-2 lg:row-span-2 lg:row-start-1")}>{aside}</div>}
      {panel}
    </div>
  );
}

function WithNotes({ setup, slot, video, playable, children, aside }: { setup: NotesSetup; slot: PlayerSlot; video: React.ReactNode; playable: boolean; children: React.ReactNode; aside?: React.ReactNode }) {
  const { scopeId, userId } = setup;
  const openKey = `tga-notes-open:${scopeId}`;
  const root = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const scrollY = React.useRef(0);
  const [open, setOpen] = React.useState(false);
  const [opened, setOpened] = React.useState(false);
  const [files, setFiles] = React.useState(setup.note?.files ?? []);
  const [handedIn, setHandedIn] = React.useState<string | null>(null);
  const [sync] = React.useState(() => new NoteSync(noteDraftKey(userId, scopeId), setup.transport ?? noteTransport(scopeId), setup.note));
  const state = React.useSyncExternalStore(sync.subscribe, sync.getState, sync.getState);
  const saved = files.length > 0 || !isEmptyDoc(state.doc);

  const show = React.useCallback(() => {
    scrollY.current = window.scrollY;
    setOpened(true);
    setOpen(true);
    try {
      sessionStorage.setItem(openKey, "1");
    } catch {
      /* Only a convenience. */
    }
  }, [openKey]);
  const close = React.useCallback(() => {
    setOpen(false);
    void sync.flush();
    try {
      sessionStorage.removeItem(openKey);
    } catch {
      /* Only a convenience. */
    }
  }, [openKey, sync]);

  // Saving goes on for as long as the page is open, whether or not the panel is.
  React.useEffect(() => {
    sync.start();
    const leave = () => void sync.flush({ leaving: true });
    const visible = () => (document.visibilityState === "hidden" ? leave() : sync.retry());
    const online = () => sync.retry();
    window.addEventListener("online", online);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", visible);
      leave();
    };
  }, [sync]);

  // Open when a link asked for it, or when it was open before a reload.
  const wanted = setup.open;
  React.useEffect(() => {
    let before = false;
    try {
      before = sessionStorage.getItem(openKey) === "1";
    } catch {
      /* Only a convenience. */
    }
    if (wanted || before) show();
  }, [openKey, show, wanted]);

  // Wide: bring the recording and notes to the top. Phone: remember the page's
  // place, fit what the keyboard leaves visible, and keep the page still.
  const first = React.useRef(true);
  React.useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    if (!open) {
      if (!first.current) {
        if (!isWide()) window.scrollTo(0, scrollY.current);
        button.current?.focus({ preventScroll: true });
      }
      return;
    }
    first.current = false;
    if (isWide()) element.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const view = window.visualViewport;
    const page = document.documentElement;
    const overflow = page.style.overflow;
    // The keyboard is up when much of the height seen at this width has gone.
    const tallest = new Map<number, number>();
    const fit = () => {
      page.style.overflow = isWide() ? overflow : "hidden";
      if (!view) return;
      element.style.setProperty("--notes-top", `${Math.max(0, view.offsetTop)}px`);
      element.style.setProperty("--notes-height", `${view.height}px`);
      const width = Math.round(view.width);
      tallest.set(width, Math.max(tallest.get(width) ?? 0, view.height));
      element.toggleAttribute("data-keyboard", !isWide() && view.height < tallest.get(width)! - 140);
    };
    fit();
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
      view?.removeEventListener("resize", fit);
      view?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
      page.style.overflow = overflow;
      element.removeAttribute("data-keyboard");
    };
  }, [open]);

  const context = React.useMemo<Notes>(() => ({ open: show, saved, handedIn }), [show, saved, handedIn]);
  const task = setup.task && handedIn === setup.task.id ? { ...setup.task, chip: "submitted" as const, maySubmit: true } : setup.task;

  return (
    <NotesContext.Provider value={context}>
      <Layout
        rootRef={root}
        open={open}
        playable={playable}
        aside={aside}
        rest={children}
        video={
          <>
            {video}
            <div className={cn("mt-4 flex flex-wrap items-center gap-x-5 gap-y-2", open && "hidden")}>
              <Button ref={button} size="lg" className="max-sm:w-full" onClick={show} aria-expanded={open}>
                <NotebookPenIcon aria-hidden="true" className="size-5" /> {saved ? "Open my notes" : playable ? "Take notes while watching" : "Take notes for this class"}
              </Button>
              <Link href="/notes" className="inline-flex min-h-11 items-center rounded-sm text-base font-semibold text-primary hover:underline max-sm:mx-auto">
                All my notes
              </Link>
              {state.status === "unsaved" && (
                <p role="status" className="w-full text-sm font-semibold text-warning">
                  {state.conflict ? "Your notes were changed on another device. Open them to choose what to keep." : "Some of your notes are not saved yet. They are kept on this device."}
                </p>
              )}
            </div>
          </>
        }
        panel={
          opened && (
            <NotesPanel
              open={open}
              onClose={close}
              sync={sync}
              state={state}
              slot={slot}
              playable={playable}
              scopeId={scopeId}
              files={files}
              onFiles={(note) => {
                setFiles(note?.files ?? []);
                if (note) sync.noteCreated(note.updatedAt);
              }}
              task={task}
              onHandedIn={setHandedIn}
              fileSource={setup.fileSource}
              sample={setup.sample}
            />
          )
        }
      />
    </NotesContext.Provider>
  );
}

/** "Your notes" in the class content list: opens the panel. */
export function NotesRow({ playable }: { playable: boolean }) {
  const notes = React.useContext(NotesContext);
  if (!notes) return null;
  return (
    <li>
      <button type="button" onClick={notes.open} className="flex min-h-16 w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left transition-colors duration-150 hover:bg-muted sm:flex-nowrap sm:px-5">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-accent-foreground">
          <NotebookPenIcon className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-base leading-snug font-semibold">Your notes</span>
          <span className="text-sm text-muted-foreground">{notes.saved ? "Only you and your teachers can see them" : playable ? "Write while you watch the recording" : "Write your own notes for this class"}</span>
        </span>
        <span className="shrink-0 max-sm:w-full max-sm:pl-14">
          {notes.saved ? (
            <Badge tone="success">
              <CheckCircle2Icon aria-hidden="true" /> Saved
            </Badge>
          ) : (
            <span className="text-sm font-semibold text-primary">Take notes</span>
          )}
        </span>
      </button>
    </li>
  );
}

/** A task row's state, updated in place when notes are handed in for it (a
 * page refresh could interrupt the recording). */
export function TaskRowState({ task }: { task: TaskLink }) {
  const handedIn = React.useContext(NotesContext)?.handedIn === task.id;
  const chip = handedIn ? "submitted" : task.chip;
  return (
    <span className="flex items-center gap-3">
      <StatusChip status={chip} />
      <span className="hidden text-sm font-semibold text-primary sm:inline">{chip === "not_started" ? "Start" : chip === "needs_another_try" ? "Try again" : "View"}</span>
    </span>
  );
}
