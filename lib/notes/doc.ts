/* A class note's formatted text: a small, closed subset of the editor's JSON.
 * Client-safe and pure. The server rebuilds every note through `cleanDoc`
 * before storing it and again when reading it, so only these nodes, marks and
 * attributes ever exist; pages render it with React elements (components/notes/
 * note-content). No HTML is stored or rendered anywhere. */

export const NOTE_MARKS = ["bold", "italic", "underline", "highlight"] as const;
export type NoteMark = (typeof NOTE_MARKS)[number];
export type NoteInline = { type: "text"; text: string; marks?: { type: NoteMark }[] } | { type: "hardBreak" } | { type: "timestamp"; attrs: { seconds: number } };
export type NoteBlock =
  | { type: "paragraph"; content?: NoteInline[] }
  | { type: "heading"; attrs: { level: 2 | 3 }; content?: NoteInline[] }
  | { type: "blockquote" | "bulletList" | "taskList" | "listItem"; content: NoteBlock[] }
  | { type: "orderedList"; attrs: { start: number }; content: NoteBlock[] }
  | { type: "taskItem"; attrs: { checked: boolean }; content: NoteBlock[] };
export type NoteDoc = { type: "doc"; content: NoteBlock[] };

/** Characters of plain text one note may hold (it also fits the TEXT column). */
export const MAX_NOTE_TEXT = 21_000;
/** Characters of JSON accepted from a browser. */
export const MAX_NOTE_JSON = 600_000;
const MAX_DEPTH = 10;
const MAX_SECONDS = 24 * 3600;

type Raw = { type?: unknown; text?: unknown; attrs?: Record<string, unknown> | null; marks?: unknown; content?: unknown };
const kids = (node: Raw): Raw[] => (Array.isArray(node.content) ? node.content.filter((c): c is Raw => Boolean(c) && typeof c === "object") : []);
// Control characters have no place in a note; tab and newline become spaces inside a line.
const cleanText = (text: string) => text.replace(/[\t\n\r]/g, " ").replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, "");

function inlines(nodes: Raw[], depth = 0): NoteInline[] {
  const out: NoteInline[] = [];
  for (const node of nodes) {
    if (node.type === "text" && typeof node.text === "string") {
      const text = cleanText(node.text);
      if (!text) continue;
      const wanted = new Set(Array.isArray(node.marks) ? node.marks.map((m: { type?: unknown } | null) => m?.type) : []);
      const marks = NOTE_MARKS.filter((m) => wanted.has(m)).map((type) => ({ type }));
      out.push(marks.length ? { type: "text", text, marks } : { type: "text", text });
    } else if (node.type === "hardBreak") out.push({ type: "hardBreak" });
    else if (node.type === "timestamp") {
      const seconds = Math.floor(Number(node.attrs?.seconds));
      if (seconds >= 0 && seconds <= MAX_SECONDS) out.push({ type: "timestamp", attrs: { seconds } });
    } else if (depth < MAX_DEPTH) out.push(...inlines(kids(node), depth + 1));
  }
  return out;
}

const INLINE = new Set<unknown>(["text", "hardBreak", "timestamp"]);
const withContent = <T extends object>(node: T, content: NoteInline[]) => (content.length ? { ...node, content } : node);

function items(node: Raw, type: "listItem" | "taskItem", depth: number): NoteBlock[] {
  return kids(node).flatMap((item): NoteBlock[] => {
    const content = blocks(item.type === "listItem" || item.type === "taskItem" ? kids(item) : [item], depth + 1);
    // An item starts with a paragraph, as the editor requires.
    if (content[0]?.type !== "paragraph") content.unshift({ type: "paragraph" });
    return [type === "taskItem" ? { type, attrs: { checked: item.attrs?.checked === true }, content } : { type, content }];
  });
}

function blocks(nodes: Raw[], depth: number): NoteBlock[] {
  const out: NoteBlock[] = [];
  for (const node of nodes) {
    if (INLINE.has(node.type)) {
      const content = inlines([node]);
      if (content.length) out.push({ type: "paragraph", content });
    } else if (node.type === "paragraph" || depth >= MAX_DEPTH) out.push(withContent({ type: "paragraph" as const }, inlines(kids(node))));
    else if (node.type === "heading") out.push(withContent({ type: "heading" as const, attrs: { level: node.attrs?.level === 3 ? (3 as const) : (2 as const) } }, inlines(kids(node))));
    else if (node.type === "blockquote") {
      const content = blocks(kids(node), depth + 1);
      if (content.length) out.push({ type: "blockquote", content });
    } else if (node.type === "bulletList" || node.type === "orderedList" || node.type === "taskList") {
      const content = items(node, node.type === "taskList" ? "taskItem" : "listItem", depth);
      if (!content.length) continue;
      const start = Math.floor(Number(node.attrs?.start ?? 1));
      out.push(node.type === "orderedList" ? { type: "orderedList", attrs: { start: start >= 0 && start < 100_000 ? start : 1 }, content } : { type: node.type, content });
    } else out.push(...blocks(kids(node), depth + 1));
  }
  return out;
}

/** Any value in, a valid note out: unknown nodes are unwrapped, unknown marks
 * and attributes dropped, key order fixed. Never throws. */
export function cleanDoc(value: unknown): NoteDoc {
  const content = blocks(value && typeof value === "object" ? kids(value as Raw) : [], 0);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** Plain text (a note from before formatting, or an old draft), a paragraph per line. */
export function docFromText(text: string): NoteDoc {
  return cleanDoc({ content: text.replace(/\r\n?/g, "\n").split("\n").map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })) });
}

export function timeLabel(seconds: number) {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = String(Math.floor(seconds % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const inlineText = (content: NoteInline[] = []) => content.map((n) => (n.type === "text" ? n.text : n.type === "hardBreak" ? "\n" : `[${timeLabel(n.attrs.seconds)}]`)).join("");

function blockText(block: NoteBlock): string {
  if (block.type === "paragraph" || block.type === "heading") return inlineText(block.content);
  return block.content
    .map((child, i) => {
      const text = blockText(child);
      if (block.type === "bulletList") return `• ${text}`;
      if (block.type === "orderedList") return `${block.attrs.start + i}. ${text}`;
      if (block.type === "taskList") return `${child.type === "taskItem" && child.attrs.checked ? "☑" : "☐"} ${text}`;
      return text;
    })
    .join("\n");
}

/** The note as plain text: what search reads, and what the `body` column keeps. */
export const noteText = (doc: NoteDoc) => doc.content.map(blockText).join("\n").trim();

/** Nothing written: no text, times or list items with anything in them. */
export const isEmptyDoc = (doc: NoteDoc) => !noteText(doc).replace(/^(?:•|\d+\.|☐|☑)?\s*$/gm, "").trim();

/** A short fingerprint of the content, for telling versions apart (not security). */
export function noteHash(doc: NoteDoc) {
  const text = JSON.stringify(cleanDoc(doc));
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
}

/** Search that forgives case, accents, Arabic vowel marks and the letters that
 * Arabic and Urdu keyboards type differently (ي/ی, ك/ک, ه/ہ). */
export function searchKey(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640\u02be\u02bf\u2018\u2019']/g, "")
    .replace(/[يىئ]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[هةۀۂۃە]/g, "ہ")
    .replace(/[أإآٱ]/g, "ا")
    .toLowerCase();
}

const RTL = /[\u0590-\u05ff\u0620-\u064a\u066e-\u06d5\u06ee-\u06ff\u0750-\u077f\u08a0-\u08c9\ufb1d-\ufdfb\ufe70-\ufefc]/;
/** The side a text starts from: its first letter decides. Null without letters. */
export function textDirection(text: string): "rtl" | "ltr" | null {
  const letter = text.match(/\p{L}/u)?.[0];
  return letter ? (RTL.test(letter) ? "rtl" : "ltr") : null;
}
