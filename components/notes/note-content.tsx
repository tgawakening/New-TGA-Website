import * as React from "react";
import { cleanDoc, noteText, textDirection, timeLabel, type NoteBlock, type NoteDoc, type NoteInline } from "@/lib/notes/doc";
import { cn } from "@/lib/utils";
import "@/styles/notes.css";

/* A note, read-only (Review, the choice between two versions). Built as React
 * elements from the closed set of nodes in lib/notes/doc: no HTML is parsed. */

const MARK = { bold: "strong", italic: "em", underline: "u", highlight: "mark" } as const;

function inline(node: NoteInline, key: number): React.ReactNode {
  if (node.type === "hardBreak") return <br key={key} />;
  if (node.type === "timestamp")
    return (
      <span key={key} className="note-time" title="Time in the recording">
        {timeLabel(node.attrs.seconds)}
      </span>
    );
  return <React.Fragment key={key}>{(node.marks ?? []).reduce<React.ReactNode>((child, mark) => React.createElement(MARK[mark.type], null, child), node.text)}</React.Fragment>;
}

function block(node: NoteBlock, key: number): React.ReactNode {
  const dir = textDirection(noteText({ type: "doc", content: [node] })) ?? undefined;
  if (node.type === "paragraph") return <p key={key} dir={dir}>{node.content?.map(inline)}</p>;
  if (node.type === "heading") return React.createElement(`h${node.attrs.level + 1}`, { key, dir, className: node.attrs.level === 2 ? "text-[1.3em]" : undefined }, node.content?.map(inline));
  const children = node.content.map(block);
  if (node.type === "blockquote") return <blockquote key={key} dir={dir}>{children}</blockquote>;
  if (node.type === "bulletList") return <ul key={key}>{children}</ul>;
  if (node.type === "orderedList") return <ol key={key} start={node.attrs.start}>{children}</ol>;
  if (node.type === "taskList") return <ul key={key} data-type="taskList">{children}</ul>;
  if (node.type !== "taskItem") return <li key={key} dir={dir}>{children}</li>;
  return (
    <li key={key} dir={dir} data-checked={node.attrs.checked}>
      <label>
        <input type="checkbox" checked={node.attrs.checked} disabled readOnly aria-label={node.attrs.checked ? "Done" : "Not done"} />
      </label>
      <div>{children}</div>
    </li>
  );
}

export function NoteContent({ doc, className }: { doc: NoteDoc; className?: string }) {
  return <div className={cn("note-content", className)}>{cleanDoc(doc).content.map(block)}</div>;
}
