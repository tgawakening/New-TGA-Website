import "server-only";
import path from "node:path";
import { GlobalFonts, PDFDocument, type SKRSContext2D } from "@napi-rs/canvas";
import bidiFactory from "bidi-js";
import { timeLabel, type NoteBlock, type NoteDoc, type NoteInline, type NoteMark } from "./doc";

/* A class note as a PDF, for the student's download and for handing in. Pure:
 * a note in, bytes out. Drawn with Skia, which shapes Arabic and Urdu (joined
 * letters, marks, ligatures) and embeds the fonts; line breaking and
 * right-to-left ordering (the Unicode bidi algorithm) are done here, so a line
 * may mix Urdu, English, bold and highlighted words.
 * Latin is Montserrat; Arabic script, and the marks Montserrat lacks, Amiri. */

export type NotePdfInput = { title: string; student: string; when: string; doc: NoteDoc };

const PAGE = { w: 595.28, h: 841.89, x: 56, top: 60, bottom: 64 };
const WIDTH = PAGE.w - PAGE.x * 2;
const INK = "#22251d", MUTED = "#6b6f62", BRAND = "#4b6a2f", RULE = "#d9d6c8", MARK = "#ffe9a3";
const bidi = bidiFactory();
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc\u02be\u02bf]/;
const NEUTRAL = /[\s\d.,:;!?()[\]{}«»"'“”‘’\-–—/\u200c-\u200f]/;
const OBJECT = "\ufffc";

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), "public", "fonts");
  for (const [file, name] of [["montserrat/montserrat-400.ttf", "NoteLatin"], ["montserrat/montserrat-700.ttf", "NoteLatinBold"], ["amiri/Amiri-Regular.ttf", "NoteArabic"], ["amiri/Amiri-Bold.ttf", "NoteArabicBold"]] as const)
    if (!GlobalFonts.registerFromPath(path.join(dir, file), name)) throw new Error(`Note PDF font missing: ${file}`);
  fontsReady = true;
}

type Style = { bold: boolean; italic: boolean; underline: boolean; highlight: boolean };
type Char = { style: Style; seconds?: number };
type Run = { text: string; style: Style; arabic: boolean; level: number; seconds?: number; width: number };
const PLAIN: Style = { bold: false, italic: false, underline: false, highlight: false };

const fontFor = (run: Pick<Run, "style" | "arabic">, size: number) => `${run.arabic ? size * 1.22 : size}px ${run.arabic ? "NoteArabic" : "NoteLatin"}${run.style.bold ? "Bold" : ""}`;

/** Paragraph text and the style of each UTF-16 unit; a time is one object character. */
function flatten(content: NoteInline[] = [], bold = false): { text: string; chars: Char[] } {
  let text = "";
  const chars: Char[] = [];
  for (const node of content) {
    if (node.type === "timestamp") {
      text += OBJECT;
      chars.push({ style: PLAIN, seconds: node.attrs.seconds });
      continue;
    }
    const value = node.type === "text" ? node.text : "\n";
    const has = (m: NoteMark) => node.type === "text" && Boolean(node.marks?.some((mark) => mark.type === m));
    const style = { bold: bold || has("bold"), italic: has("italic"), underline: has("underline"), highlight: has("highlight") };
    text += value;
    for (let i = 0; i < value.length; i++) chars.push({ style });
  }
  return { text, chars };
}

export function noteTextDirection(text: string): "rtl" | "ltr" {
  const plain = text.replace(/\ufffc/g, "");
  return bidi.getEmbeddingLevels(plain || " ", "auto").paragraphs[0]?.level % 2 ? "rtl" : "ltr";
}

class Paragraph {
  private levels: Uint8Array;
  private arabic: boolean[];
  readonly rtl: boolean;
  constructor(
    private ctx: SKRSContext2D,
    private text: string,
    private chars: Char[],
    private size: number,
  ) {
    this.rtl = noteTextDirection(text) === "rtl";
    this.levels = bidi.getEmbeddingLevels(text, this.rtl ? "rtl" : "ltr").levels;
    // Spaces, digits and punctuation take the font of the words before them.
    let current = this.rtl;
    this.arabic = Array.from({ length: text.length }, (_, i) => (NEUTRAL.test(text[i]) || text[i] === OBJECT ? current : (current = ARABIC.test(text[i]) || (current && /\p{M}/u.test(text[i])))));
  }

  private runs(start: number, end: number): Run[] {
    const out: Run[] = [];
    let from = start;
    const cut = (to: number) => {
      if (to <= from) return;
      const { style, seconds } = this.chars[from];
      const run: Run = { text: this.text.slice(from, to), style, arabic: this.arabic[from], level: this.levels[from], seconds, width: 0 };
      if (seconds !== undefined) {
        this.ctx.font = fontFor({ style: { ...PLAIN, bold: true }, arabic: false }, this.size * 0.82);
        run.width = this.ctx.measureText(timeLabel(seconds)).width + this.size * 1.5;
      } else {
        this.ctx.font = fontFor(run, this.size);
        this.ctx.direction = run.level % 2 ? "rtl" : "ltr";
        run.width = this.ctx.measureText(run.text).width;
      }
      out.push(run);
      from = to;
    };
    for (let i = start + 1; i < end; i++)
      if (this.chars[i].style !== this.chars[i - 1].style || this.arabic[i] !== this.arabic[i - 1] || this.levels[i] !== this.levels[i - 1] || this.chars[i].seconds !== undefined || this.chars[i - 1].seconds !== undefined) cut(i);
    cut(end);
    return out;
  }
  private measure = (start: number, end: number) => this.runs(start, end).reduce((sum, r) => sum + r.width, 0);

  /** Lines as character ranges, broken at spaces; a word wider than the line is split. */
  lines(width: number): Run[][] {
    const out: Run[][] = [];
    let from = 0;
    for (const part of this.text.split("\n")) {
      const end = from + part.length;
      let start = from, last = from;
      for (const word of part.matchAll(/\S+\s*/g)) {
        const at = from + word.index;
        const stop = at + word[0].trimEnd().length;
        if (this.measure(start, stop) > width) {
          if (last > start) {
            out.push(this.visual(start, last));
            start = at;
          }
          while (this.measure(start, stop) > width && stop - start > 1) {
            let fit = start + 1;
            while (fit < stop && this.measure(start, fit + 1) <= width) fit++;
            // Never between the halves of one character, or a letter and its mark.
            while (fit > start + 1 && /[\udc00-\udfff\p{M}]/u.test(this.text[fit])) fit--;
            out.push(this.visual(start, fit));
            start = fit;
          }
        }
        last = stop;
      }
      out.push(this.visual(start, Math.max(start, last)));
      from = end + 1;
    }
    return out;
  }

  /** Runs in the order they are drawn, left to right (Unicode bidi rule L2). */
  private visual(start: number, end: number) {
    const runs = this.runs(start, end);
    const top = Math.max(0, ...runs.map((r) => r.level));
    for (let level = top; level > 0; level--)
      for (let i = 0; i < runs.length; i++) {
        if (runs[i].level < level) continue;
        let j = i;
        while (j < runs.length && runs[j].level >= level) j++;
        runs.splice(i, j - i, ...runs.slice(i, j).reverse());
        i = j;
      }
    return runs;
  }
}

type Marker = { text: string } | { checked: boolean };

class Writer {
  private pdf: PDFDocument;
  private ctx!: SKRSContext2D;
  private y = 0;
  private page = 0;
  constructor(private input: NotePdfInput) {
    registerFonts();
    this.pdf = new PDFDocument({ title: input.title, author: input.student, creator: "The Global Awakening" });
    this.newPage();
  }

  private newPage() {
    if (this.page) this.pdf.endPage();
    this.page += 1;
    this.ctx = this.pdf.beginPage(PAGE.w, PAGE.h) as unknown as SKRSContext2D;
    this.ctx.textBaseline = "alphabetic";
    this.ctx.textAlign = "left";
    this.y = PAGE.top;
    this.line([["The Global Awakening", MUTED]], PAGE.x, PAGE.h - 34, 8);
    this.ctx.font = fontFor({ style: PLAIN, arabic: false }, 8);
    this.ctx.fillStyle = MUTED;
    this.ctx.fillText(`Page ${this.page}`, PAGE.w - PAGE.x - this.ctx.measureText(`Page ${this.page}`).width, PAGE.h - 34);
  }
  private line(parts: [string, string][], x: number, y: number, size: number) {
    for (const [text, color] of parts) {
      this.ctx.font = fontFor({ style: PLAIN, arabic: false }, size);
      this.ctx.fillStyle = color;
      this.ctx.direction = "ltr";
      this.ctx.fillText(text, x, y);
      x += this.ctx.measureText(text).width;
    }
  }
  private room(height: number) {
    if (this.y + height > PAGE.h - PAGE.bottom) this.newPage();
  }

  /** One paragraph. `left`/`right`: how far it is indented from each side. */
  text(content: NoteInline[] | undefined, o: { size: number; left?: number; right?: number; bold?: boolean; color?: string; after?: number; marker?: Marker; done?: boolean; quote?: number }) {
    const { text, chars } = flatten(content, o.bold);
    const left = PAGE.x + (o.left ?? 0), width = WIDTH - (o.left ?? 0) - (o.right ?? 0);
    const paragraph = new Paragraph(this.ctx, text, chars, o.size);
    const height = o.size * (ARABIC.test(text) ? 1.95 : 1.6);
    paragraph.lines(width).forEach((runs, index) => {
      this.room(height);
      const base = this.y + height * 0.68;
      if (o.quote) {
        this.ctx.fillStyle = BRAND;
        for (let q = 0; q < o.quote; q++) this.ctx.fillRect(paragraph.rtl ? PAGE.w - PAGE.x - 2.5 - q * 14 : PAGE.x + q * 14, this.y, 2.5, height);
      }
      if (o.marker && index === 0) this.marker(o.marker, paragraph.rtl, paragraph.rtl ? left + width : left, base, o.size);
      let x = paragraph.rtl ? left + width - runs.reduce((sum, r) => sum + r.width, 0) : left;
      for (const run of runs) {
        this.draw(run, x, base, o.size, height, o.done ? MUTED : (o.color ?? INK));
        x += run.width;
      }
      this.y += height;
    });
    this.y += o.after ?? 0;
  }

  private draw(run: Run, x: number, y: number, size: number, height: number, color: string) {
    const { ctx } = this;
    if (run.seconds !== undefined) {
      // A time in the recording: a small labelled pill with a play mark.
      const h = size * 1.3, w = run.width - size * 0.3, top = y - size * 0.98;
      ctx.fillStyle = "#e9efdf";
      ctx.beginPath();
      ctx.roundRect(x, top, w, h, h / 2);
      ctx.fill();
      ctx.fillStyle = BRAND;
      ctx.beginPath();
      ctx.moveTo(x + size * 0.45, top + h * 0.28);
      ctx.lineTo(x + size * 0.45, top + h * 0.72);
      ctx.lineTo(x + size * 0.82, top + h * 0.5);
      ctx.fill();
      ctx.font = fontFor({ style: { ...PLAIN, bold: true }, arabic: false }, size * 0.82);
      ctx.direction = "ltr";
      ctx.fillText(timeLabel(run.seconds), x + size * 0.95, y - size * 0.04);
      return;
    }
    if (run.style.highlight) {
      ctx.fillStyle = MARK;
      ctx.fillRect(x, y - height * 0.56, run.width, height * 0.8);
    }
    ctx.fillStyle = color;
    ctx.font = fontFor(run, size);
    ctx.direction = run.level % 2 ? "rtl" : "ltr";
    if (run.style.italic) {
      // No italic files: slant the upright letters.
      ctx.save();
      ctx.transform(1, 0, run.arabic ? 0.12 : -0.2, 1, x, y);
      ctx.fillText(run.text, 0, 0);
      ctx.restore();
    } else ctx.fillText(run.text, x, y);
    if (run.style.underline) ctx.fillRect(x, y + size * (run.arabic ? 0.42 : 0.16), run.width, size * 0.06);
  }

  /** `edge`: the text's starting edge; the marker sits just outside it. */
  private marker(marker: Marker, rtl: boolean, edge: number, y: number, size: number) {
    const { ctx } = this;
    if ("checked" in marker) {
      const box = size * 0.85, x = rtl ? edge + 7 : edge - 7 - box, top = y - box * 0.88;
      ctx.lineWidth = 1;
      ctx.strokeStyle = ctx.fillStyle = marker.checked ? BRAND : MUTED;
      ctx.beginPath();
      ctx.roundRect(x, top, box, box, 2);
      if (!marker.checked) return ctx.stroke();
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x + box * 0.24, top + box * 0.52);
      ctx.lineTo(x + box * 0.43, top + box * 0.72);
      ctx.lineTo(x + box * 0.77, top + box * 0.3);
      return ctx.stroke();
    }
    ctx.fillStyle = BRAND;
    if (marker.text === "•") {
      ctx.beginPath();
      ctx.arc(rtl ? edge + 10 : edge - 10, y - size * 0.3, size * 0.16, 0, Math.PI * 2);
      return ctx.fill();
    }
    ctx.font = fontFor({ style: PLAIN, arabic: false }, size);
    ctx.direction = "ltr";
    ctx.fillText(marker.text, rtl ? edge + 6 : edge - 6 - ctx.measureText(marker.text).width, y);
  }

  gap(height: number) {
    this.y += height;
  }
  rule() {
    this.ctx.fillStyle = RULE;
    this.ctx.fillRect(PAGE.x, this.y, WIDTH, 1);
    this.y += 18;
  }

  blocks(list: NoteBlock[], indent = { left: 0, right: 0, quote: 0 }, marker?: Marker, done = false) {
    list.forEach((block, i) => {
      const mark = i === 0 ? marker : undefined;
      if (block.type === "paragraph") {
        this.text(block.content, { size: 11, ...this.sides(block, indent), quote: indent.quote, marker: mark, done, after: marker ? 2 : 5 });
      } else if (block.type === "heading") {
        this.gap(6);
        this.room(70);
        this.text(block.content, { size: block.attrs.level === 2 ? 15 : 13, bold: true, ...this.sides(block, indent), quote: indent.quote, after: 4 });
      } else if (block.type === "blockquote") {
        this.blocks(block.content, { left: indent.left + 14, right: indent.right + 14, quote: indent.quote + 1 }, undefined, done);
        this.gap(3);
      } else if (block.type === "bulletList" || block.type === "orderedList" || block.type === "taskList") {
        block.content.forEach((item, n) => {
          if (item.type !== "listItem" && item.type !== "taskItem") return;
          const step = 22;
          const own: Marker = item.type === "taskItem" ? { checked: item.attrs.checked } : { text: block.type === "orderedList" ? `${block.attrs.start + n}.` : "•" };
          this.blocks(item.content, { ...indent, left: indent.left + step, right: indent.right + step }, own, item.type === "taskItem" && item.attrs.checked);
        });
        this.gap(3);
      }
    });
  }
  /** Indentation belongs to the side a paragraph starts from. */
  private sides(block: { content?: NoteInline[] }, indent: { left: number; right: number }) {
    return noteTextDirection(flatten(block.content).text) === "rtl" ? { right: indent.right } : { left: indent.left };
  }

  finish() {
    this.pdf.endPage();
    return new Uint8Array(this.pdf.close());
  }
}

export function notePdf(input: NotePdfInput): Uint8Array {
  const out = new Writer(input);
  const plain = (text: string): NoteInline[] => [{ type: "text", text }];
  out.text(plain("Class notes"), { size: 9, color: BRAND, bold: true, after: 2 });
  out.text(plain(input.title), { size: 20, bold: true, after: 4 });
  out.text(plain(input.student), { size: 11, after: 0 });
  out.text(plain(input.when), { size: 9.5, color: MUTED, after: 10 });
  out.rule();
  out.blocks(input.doc.content);
  return out.finish();
}
