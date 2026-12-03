import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { degrees, EncryptedPDFError, LineCapStyle, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import sharp from "sharp";

/* Flatten review marks onto a copy of a submitted file ("Download marked copy").
 * Pure: bytes in, bytes out. It never reads or writes storage, so the original
 * stays untouched; the copy is built in memory on every request.
 *
 * Marks are stored in normalised 0..1 coordinates of the page AS THE VIEWER
 * SHOWS IT (react-pdf: the CropBox, after /Rotate). Each page gets a "display
 * frame" that maps those coordinates back into PDF user space, so marks land
 * where the teacher drew them on rotated and cropped pages too. An image
 * becomes a one-page PDF the image's shape (EXIF orientation applied, as the
 * browser does). A comments page lists every numbered pin's text. */

export type MarkAnnotation = {
  page: number;
  type: "pin" | "highlight" | "pen" | "text";
  x: number;
  y: number;
  w: number | null;
  h: number | null;
  path: [number, number][] | null;
  body: string | null;
  color: string | null;
};

export type MarkedCopyInput = {
  source: { kind: "pdf" | "image"; bytes: Uint8Array };
  /** In creation order: pins are numbered in this order, as on screen. */
  annotations: MarkAnnotation[];
  summary: { task: string; student: string; filename: string; rubric: string | null; generatedAt: Date };
  /** A TTF with Latin Extended (Montserrat) so "Mā shāʾ Allāh" survives; Helvetica otherwise. */
  fonts?: { regular: Uint8Array; bold: Uint8Array } | null;
};

export class MarkedCopyError extends Error {}

let appFonts: Promise<{ regular: Uint8Array; bold: Uint8Array } | null> | null = null;
/** The app's own Montserrat files (Latin Extended), read once; null (Helvetica) if they cannot be read. */
export function appMarkFonts() {
  appFonts ??= Promise.all(["montserrat-400.ttf", "montserrat-600.ttf"].map((name) => readFile(path.join(process.cwd(), "public", "fonts", "montserrat", name))))
    .then(([regular, bold]) => ({ regular: new Uint8Array(regular), bold: new Uint8Array(bold) }))
    .catch(() => null);
  return appFonts;
}

/* The light-theme review colours (styles/app-theme.css), in sRGB. */
const COLOURS = {
  gold: { stroke: rgb(0.55, 0.39, 0.08), fill: rgb(0.91, 0.7, 0.25), ink: rgb(0.24, 0.16, 0.07) },
  teal: { stroke: rgb(0, 0.39, 0.43), fill: rgb(0, 0.39, 0.43), ink: rgb(1, 1, 1) },
  rose: { stroke: rgb(0.75, 0.2, 0.17), fill: rgb(0.75, 0.2, 0.17), ink: rgb(1, 1, 1) },
} satisfies Record<string, { stroke: RGB; fill: RGB; ink: RGB }>;
const colourOf = (value: string | null) => COLOURS[value === "teal" || value === "rose" ? value : "gold"];
const WHITE = rgb(1, 1, 1);
const INK = rgb(0.12, 0.13, 0.15);
const MUTED = rgb(0.38, 0.4, 0.44);
const RULE = rgb(0.82, 0.83, 0.85);

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const unit = (n: number) => (Number.isFinite(n) ? clamp(n, 0, 1) : 0);

/** A page as the viewer shows it: `width` x `height` points, origin top-left, y down. */
export function displayFrame(page: { getCropBox(): { x: number; y: number; width: number; height: number }; getRotation(): { angle: number } }) {
  const box = page.getCropBox();
  const rotation = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;
  const quarter = rotation === 90 || rotation === 270;
  const width = quarter ? box.height : box.width;
  const height = quarter ? box.width : box.height;
  /** Display point (dx, dy) -> PDF user space. The page is shown turned `rotation` degrees clockwise. */
  const map = (dx: number, dy: number): { x: number; y: number } => {
    switch (rotation) {
      case 90:
        return { x: box.x + dy, y: box.y + dx };
      case 180:
        return { x: box.x + box.width - dx, y: box.y + dy };
      case 270:
        return { x: box.x + box.width - dy, y: box.y + box.height - dx };
      default:
        return { x: box.x + dx, y: box.y + box.height - dy };
    }
  };
  return { width, height, rotation, map };
}

type Frame = ReturnType<typeof displayFrame>;

type Fonts = { regular: PDFFont; bold: PDFFont; canDraw: (char: string) => boolean };

async function loadFonts(doc: PDFDocument, bytes: MarkedCopyInput["fonts"]): Promise<Fonts> {
  if (bytes) {
    try {
      doc.registerFontkit(fontkit);
      const face = fontkit.create(Buffer.from(bytes.regular)) as unknown as { hasGlyphForCodePoint?: (codePoint: number) => boolean };
      const [regular, bold] = await Promise.all([doc.embedFont(bytes.regular, { subset: true }), doc.embedFont(bytes.bold, { subset: true })]);
      const cp = (char: string) => char.codePointAt(0) ?? 0;
      if (typeof face.hasGlyphForCodePoint !== "function") throw new Error("Unexpected font object.");
      return { regular, bold, canDraw: (char) => char === " " || Boolean(face.hasGlyphForCodePoint?.(cp(char))) };
    } catch {
      // Fall through to the standard font.
    }
  }
  const [regular, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  return {
    regular,
    bold,
    canDraw: (char) => {
      try {
        regular.encodeText(char);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Only characters the font can draw: accents fall back to the base letter, anything else to "?". */
export function drawableText(text: string, canDraw: (char: string) => boolean) {
  let out = "";
  // ʾ / ʿ (hamza, ʿayn in transliteration) draw as stray spacing marks; a typographic apostrophe reads right.
  for (const char of text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[ʾʿ]/g, "’")) {
    if (char === "\n" || canDraw(char)) out += char;
    else if (/[ʾʿ‘’`´]/.test(char) && canDraw("'")) out += "'";
    else if (/[“”]/.test(char) && canDraw('"')) out += '"';
    else if (/[–—]/.test(char) && canDraw("-")) out += "-";
    else {
      const base = char.normalize("NFD").replace(/\p{M}+/gu, "");
      out += base && [...base].every(canDraw) ? base : "?";
    }
  }
  return out;
}

/* ---------- drawing in display space ---------- */

function rect(page: PDFPage, f: Frame, x: number, y: number, w: number, h: number, style: Parameters<PDFPage["drawRectangle"]>[0]) {
  const a = f.map(x, y);
  const b = f.map(x + w, y + h);
  page.drawRectangle({ ...style, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
}

function drawHighlight(page: PDFPage, f: Frame, a: MarkAnnotation) {
  if (a.w == null || a.h == null) return;
  const c = colourOf(a.color);
  rect(page, f, unit(a.x) * f.width, unit(a.y) * f.height, unit(a.w) * f.width, unit(a.h) * f.height, {
    color: c.fill,
    opacity: 0.28,
    borderColor: c.stroke,
    borderWidth: clamp(f.width * 0.002, 0.75, 2),
    borderOpacity: 1,
  });
}

function drawPen(page: PDFPage, f: Frame, a: MarkAnnotation) {
  if (!a.path || a.path.length < 2) return;
  const c = colourOf(a.color);
  const thickness = clamp(f.width * 0.004, 1.2, 5);
  const points = a.path.map(([x, y]) => f.map(unit(x) * f.width, unit(y) * f.height));
  for (let i = 1; i < points.length; i++) page.drawLine({ start: points[i - 1], end: points[i], thickness, color: c.stroke, lineCap: LineCapStyle.Round });
}

/** The on-screen pin: a numbered bubble centred above the point, its bottom-left corner square. */
function drawPin(page: PDFPage, f: Frame, a: MarkAnnotation, n: number, fonts: Fonts) {
  const c = colourOf(a.color);
  const r = clamp(f.width * 0.02, 7, 14);
  const px = clamp(unit(a.x) * f.width, r, f.width - r);
  const py = clamp(unit(a.y) * f.height, 2 * r, f.height);
  const shape = (grow: number, color: RGB) => {
    const centre = f.map(px, py - r);
    page.drawCircle({ x: centre.x, y: centre.y, size: r + grow, color });
    rect(page, f, px - r - grow, py - r, r + grow, r + grow, { color });
  };
  shape(1.5, WHITE);
  shape(0, c.fill);
  const label = String(n);
  const size = r * (label.length > 2 ? 0.8 : 1.05);
  const width = fonts.bold.widthOfTextAtSize(label, size);
  const origin = f.map(px - width / 2, py - r + size * 0.36);
  page.drawText(label, { x: origin.x, y: origin.y, size, font: fonts.bold, color: c.ink, rotate: degrees(f.rotation) });
}

/* ---------- the comments page ---------- */

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/ +/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) lines.push(line);
        // A single word wider than the column is broken by characters.
        let rest = word;
        while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
          let cut = rest.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
          lines.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        line = rest;
      }
    }
    lines.push(line);
  }
  return lines;
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Europe/London" });

function commentsPages(doc: PDFDocument, input: MarkedCopyInput, pins: { n: number; page: number; body: string; color: string | null }[], fonts: Fonts) {
  const W = 595.28, H = 841.89, M = 56, column = W - 2 * M;
  const t = (s: string) => drawableText(s, fonts.canDraw);
  let page = doc.addPage([W, H]);
  let y = H - M;
  const ensure = (needed: number) => {
    if (y - needed >= M) return;
    page = doc.addPage([W, H]);
    y = H - M;
  };
  const write = (text: string, size: number, font: PDFFont, color = INK, indent = 0, gap = 1.45) => {
    for (const line of wrap(t(text), font, size, column - indent)) {
      ensure(size * gap);
      y -= size;
      page.drawText(line, { x: M + indent, y, size, font, color });
      y -= size * (gap - 1);
    }
  };

  write("Marked copy", 24, fonts.bold);
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: RULE });
  y -= 18;
  const rows: [string, string][] = [
    ["Task", input.summary.task],
    ["Student", input.summary.student],
    ["File", input.summary.filename],
    ...(input.summary.rubric ? ([["Rubric", input.summary.rubric]] as [string, string][]) : []),
    ["Made", dateFmt.format(input.summary.generatedAt)],
  ];
  for (const [label, value] of rows) {
    ensure(16);
    page.drawText(t(label), { x: M, y: y - 11, size: 11, font: fonts.bold, color: MUTED });
    const lines = wrap(t(value), fonts.regular, 11, column - 80);
    lines.forEach((line, i) => page.drawText(line, { x: M + 80, y: y - 11 - i * 16, size: 11, font: fonts.regular, color: INK }));
    y -= Math.max(1, lines.length) * 16 + 2;
  }
  y -= 14;
  write("Comments", 16, fonts.bold);
  y -= 4;
  if (!pins.length) write("No pinned comments on this file.", 11, fonts.regular, MUTED);
  for (const pin of pins) {
    ensure(34);
    const c = colourOf(pin.color);
    const top = y;
    page.drawCircle({ x: M + 9, y: top - 9, size: 9, color: c.fill });
    const label = String(pin.n);
    const size = label.length > 2 ? 7 : 9;
    page.drawText(label, { x: M + 9 - fonts.bold.widthOfTextAtSize(label, size) / 2, y: top - 12, size, font: fonts.bold, color: c.ink });
    page.drawText(`Page ${pin.page}`, { x: M + 28, y: top - 12, size: 9, font: fonts.bold, color: MUTED });
    y = top - 18;
    write(pin.body, 11, fonts.regular, INK, 28);
    y -= 8;
  }
  page.drawText(t("Marks were added in the review screen. The student's original file is unchanged."), { x: M, y: M - 8, size: 8.5, font: fonts.regular, color: MUTED });
}

/* ---------- entry point ---------- */

const MAX_IMAGE_PIXELS = 80_000_000;

async function sourceDocument(source: MarkedCopyInput["source"]) {
  if (source.kind === "pdf") {
    try {
      const doc = await PDFDocument.load(source.bytes, { updateMetadata: false });
      if (!doc.getPageCount()) throw new MarkedCopyError("This PDF has no pages.");
      return doc;
    } catch (error) {
      if (error instanceof MarkedCopyError) throw error;
      if (error instanceof EncryptedPDFError) throw new MarkedCopyError("This PDF is password-protected, so a marked copy cannot be made.");
      throw new MarkedCopyError("This PDF could not be read, so a marked copy cannot be made.");
    }
  }
  let image: { data: Buffer; info: { width: number; height: number }; jpeg: boolean };
  try {
    const pipeline = sharp(source.bytes, { limitInputPixels: MAX_IMAGE_PIXELS, animated: false }).rotate();
    const meta = await sharp(source.bytes, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    const jpeg = meta.format === "jpeg";
    const out = await (jpeg ? pipeline.jpeg({ quality: 92 }) : pipeline.png()).toBuffer({ resolveWithObject: true });
    image = { ...out, jpeg };
  } catch {
    throw new MarkedCopyError("This image could not be read, so a marked copy cannot be made.");
  }
  const doc = await PDFDocument.create();
  const scale = 842 / Math.max(image.info.width, image.info.height);
  const width = image.info.width * scale;
  const height = image.info.height * scale;
  const embedded = image.jpeg ? await doc.embedJpg(image.data) : await doc.embedPng(image.data);
  doc.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
  return doc;
}

export async function renderMarkedCopy(input: MarkedCopyInput): Promise<Uint8Array> {
  const doc = await sourceDocument(input.source);
  const fonts = await loadFonts(doc, input.fonts);
  const pages = doc.getPages();

  // Pins are numbered across the file in creation order, exactly as on screen.
  const pins: { n: number; page: number; body: string; color: string | null; mark: MarkAnnotation }[] = [];
  for (const a of input.annotations) if (a.type === "pin" || a.type === "text") pins.push({ n: pins.length + 1, page: a.page, body: a.body ?? "", color: a.color, mark: a });

  pages.forEach((page, index) => {
    const marks = input.annotations.filter((a) => a.page === index + 1);
    if (!marks.length) return;
    const frame = displayFrame(page);
    for (const a of marks) if (a.type === "highlight") drawHighlight(page, frame, a);
    for (const a of marks) if (a.type === "pen") drawPen(page, frame, a);
    for (const pin of pins) if (pin.page === index + 1) drawPin(page, frame, pin.mark, pin.n, fonts);
  });

  commentsPages(doc, input, pins, fonts);
  doc.setTitle(drawableText(`${input.summary.task}: marked copy`, () => true));
  doc.setProducer("The Global Awakening");
  doc.setModificationDate(input.summary.generatedAt);
  return doc.save({ useObjectStreams: true });
}
