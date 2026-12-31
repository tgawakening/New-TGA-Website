"use client";

import * as React from "react";
import { Extension, mergeAttributes, Node } from "@tiptap/core";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { BoldIcon, HeadingIcon, HighlighterIcon, ItalicIcon, ListChecksIcon, ListIcon, ListOrderedIcon, QuoteIcon, RedoIcon, TimerIcon, UnderlineIcon, UndoIcon } from "lucide-react";
import { textDirection, timeLabel, type NoteDoc } from "@/lib/notes/doc";
import { cn } from "@/lib/utils";
import "@/styles/notes.css";

/* The notes editor (Tiptap). Loaded only when the notes panel first opens. It
 * can make exactly what lib/notes/doc keeps; anything else pasted in is
 * reduced to that. */

/** A moment in the recording, as one unbreakable piece of text. */
const Timestamp = Node.create({
  name: "timestamp",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({ seconds: { default: 0, parseHTML: (el) => Math.max(0, Math.floor(Number(el.getAttribute("data-timestamp")) || 0)), renderHTML: (attrs) => ({ "data-timestamp": attrs.seconds }) } }),
  parseHTML: () => [{ tag: "span[data-timestamp]" }],
  renderHTML: ({ node, HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { class: "note-time", role: "button", "aria-label": `Go to ${timeLabel(node.attrs.seconds)} in the recording` }), timeLabel(node.attrs.seconds)],
  renderText: ({ node }) => `[${timeLabel(node.attrs.seconds)}]`,
});

/** Each paragraph, heading and list item reads from the side of its own first
 * letter; an empty one follows the line before it. */
const AutoDirection = Extension.create({
  name: "autoDirection",
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        decorations(state) {
          const found: Decoration[] = [];
          let last: "rtl" | "ltr" = "ltr";
          state.doc.descendants((node, pos) => {
            if (!node.isBlock) return false;
            if (/list$/i.test(node.type.name)) return true;
            const dir: "rtl" | "ltr" = textDirection(node.textContent) ?? last;
            if (node.isTextblock) last = dir;
            found.push(Decoration.node(pos, pos + node.nodeSize, { dir }));
            return true;
          });
          return DecorationSet.create(state.doc, found);
        },
      },
    }),
  ],
});

type Tool = { label: string; icon: React.ComponentType<{ className?: string }>; run: (editor: Editor) => void; active?: string; attrs?: object; can?: "undo" | "redo" };
const chain = (editor: Editor) => editor.chain().focus();
const TOOLS: Tool[][] = [
  [
    { label: "Bold", icon: BoldIcon, active: "bold", run: (e) => chain(e).toggleBold().run() },
    { label: "Italic", icon: ItalicIcon, active: "italic", run: (e) => chain(e).toggleItalic().run() },
    { label: "Underline", icon: UnderlineIcon, active: "underline", run: (e) => chain(e).toggleUnderline().run() },
    { label: "Highlight", icon: HighlighterIcon, active: "highlight", run: (e) => chain(e).toggleHighlight().run() },
  ],
  [
    { label: "Heading", icon: HeadingIcon, active: "heading", run: (e) => chain(e).toggleHeading({ level: 2 }).run() },
    { label: "Bullet list", icon: ListIcon, active: "bulletList", run: (e) => chain(e).toggleBulletList().run() },
    { label: "Numbered list", icon: ListOrderedIcon, active: "orderedList", run: (e) => chain(e).toggleOrderedList().run() },
    { label: "Checklist", icon: ListChecksIcon, active: "taskList", run: (e) => chain(e).toggleTaskList().run() },
    { label: "Quote", icon: QuoteIcon, active: "blockquote", run: (e) => chain(e).toggleBlockquote().run() },
  ],
  [
    { label: "Undo", icon: UndoIcon, can: "undo", run: (e) => chain(e).undo().run() },
    { label: "Redo", icon: RedoIcon, can: "redo", run: (e) => chain(e).redo().run() },
  ],
];
// A press on the toolbar must not take the cursor (and a phone's keyboard) away.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

export function NotesEditor({
  doc,
  revision,
  onChange,
  onSeek,
  getTime,
  timestamps,
  autoFocus,
}: {
  doc: NoteDoc;
  /** `doc` is only read again when this changes; otherwise the editor leads. */
  revision: number;
  onChange: (doc: unknown) => void;
  onSeek: (seconds: number) => void;
  /** The recording's current time, or null after telling the student why not. */
  getTime: () => Promise<number | null>;
  /** The page has a recording that can be timed. */
  timestamps: boolean;
  autoFocus: boolean;
}) {
  const latest = React.useRef({ onChange, onSeek });
  React.useEffect(() => {
    latest.current = { onChange, onSeek };
  });
  const timeOf = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-timestamp]") : null);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, code: false, codeBlock: false, strike: false, horizontalRule: false, link: false, trailingNode: false }),
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Write what you learn…" }),
      Timestamp,
      AutoDirection,
    ],
    content: doc,
    autofocus: autoFocus ? "end" : false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "note-content", role: "textbox", "aria-multiline": "true", "aria-label": "Your notes" },
      handleDOMEvents: {
        // Tapping a time jumps there; it does not move the cursor or open the keyboard.
        mousedown: (_view, event) => {
          if (!timeOf(event)) return false;
          event.preventDefault();
          return true;
        },
        click: (_view, event) => {
          const time = timeOf(event);
          if (!time) return false;
          event.preventDefault();
          latest.current.onSeek(Number(time.dataset.timestamp));
          return true;
        },
      },
    },
    onUpdate: ({ editor: e }) => latest.current.onChange(e.getJSON()),
  });

  const shown = React.useRef(revision);
  React.useEffect(() => {
    if (!editor || shown.current === revision) return;
    shown.current = revision;
    editor.commands.setContent(doc, { emitUpdate: false });
  }, [editor, revision, doc]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const on: Record<string, boolean> = {};
      for (const tool of TOOLS.flat()) on[tool.label] = !e ? false : tool.can ? (tool.can === "undo" ? e.can().undo() : e.can().redo()) : e.isActive(tool.active!);
      return on;
    },
  });

  const addTime = async () => {
    const seconds = await getTime();
    if (seconds === null || !editor) return;
    editor.chain().focus().insertContent([{ type: "timestamp", attrs: { seconds: Math.floor(seconds) } }, { type: "text", text: " " }]).run();
  };

  if (!editor) return null;
  return (
    <>
      <div role="toolbar" aria-label="Formatting" className="notes-toolbar flex shrink-0 items-center gap-x-1 gap-y-1 border-b border-border px-2 py-1.5 max-lg:overflow-x-auto lg:flex-wrap lg:px-3">
        {timestamps && (
          // Always in reach on a phone, where the other tools scroll sideways.
          <span className="shrink-0 bg-card pr-1 max-lg:sticky max-lg:-left-2 max-lg:z-10 max-lg:-ml-2 max-lg:pl-2">
            <button type="button" onMouseDown={keepFocus} onClick={() => void addTime()} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-brand-soft px-3.5 text-sm font-semibold whitespace-nowrap text-accent-foreground outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/40">
              <TimerIcon className="size-4" aria-hidden="true" /> Add timestamp
            </button>
          </span>
        )}
        {TOOLS.map((group, i) => (
          <div key={i} role="group" className="flex shrink-0 items-center gap-0.5 border-border not-first:border-l not-first:pl-1">
            {group.map((tool) => (
              <button
                key={tool.label}
                type="button"
                title={tool.label}
                aria-label={tool.label}
                aria-pressed={tool.can ? undefined : active?.[tool.label]}
                aria-disabled={tool.can ? !active?.[tool.label] : undefined}
                onMouseDown={keepFocus}
                onClick={() => tool.run(editor)}
                className={cn(
                  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40 lg:h-9 lg:w-9",
                  !tool.can && active?.[tool.label] && "bg-primary text-primary-foreground hover:bg-primary/90",
                  tool.can && !active?.[tool.label] && "opacity-35",
                )}
              >
                <tool.icon className="size-[1.15rem]" />
              </button>
            ))}
          </div>
        ))}
      </div>
      <EditorContent editor={editor} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 text-lg [&>.ProseMirror]:pb-10" />
    </>
  );
}
