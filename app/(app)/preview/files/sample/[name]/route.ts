import { notFound } from "next/navigation";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import sharp from "sharp";
import { getSirahWorkspaceAccess } from "@/lib/auth/sirah-workspace";
import { imageThumbnail, pdfThumbnail } from "@/lib/files/thumbnail";
import { appMarkFonts, renderMarkedCopy, type MarkAnnotation } from "@/lib/files/annotated-pdf";
import { submissionFixture } from "@/lib/classwork/fixtures";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* DESIGN PREVIEW ONLY: generated sample files for /preview/files. Served in
 * development, and in production only to the Super Admin. No stored file and
 * no student data is ever read. "deck.pdf" and "doc.pdf" stand in for what the
 * converter returns for a PPTX and a DOCX; thumbnails are rendered by the real
 * pipeline functions (lib/files/thumbnail). */

const TEAL = rgb(0.06, 0.37, 0.4);
const INK = rgb(0.13, 0.16, 0.2);
const MUTED = rgb(0.38, 0.41, 0.45);
const PAPER = rgb(0.985, 0.976, 0.957);
const GOLD = rgb(0.83, 0.62, 0.2);

const SLIDES: [string, string[]][] = [
  ["The Year of Sorrow", ["Week 7 of Beyond Chronology", "Reading circle and discussion"]],
  ["Where we are in the story", ["The boycott of Banu Hashim has ended", "Ten years since the first revelation", "Two great losses in one year"]],
  ["Khadijah: the first believer", ["Support when no one else believed", "Wealth spent for the message", "Twenty-five years of marriage"]],
  ["Abu Talib: the protector", ["Clan protection in Makkah", "Why his death changed everything", "Questions of faith and loyalty"]],
  ["The journey to Ta'if", ["Seeking a new home for the message", "Rejection and the supplication", "Mercy in the face of harm"]],
  ["Reflection for this week", ["What did patience look like in Makkah?", "Write 300 words in the task box", "Share one question for the circle"]],
];

function bulletPage(page: PDFPage, title: string, lines: string[], fonts: { bold: PDFFont; body: PDFFont }, n: number, total: number) {
  const { width, height } = page.getSize();
  page.drawRectangle({ x: 0, y: 0, width, height, color: PAPER });
  page.drawRectangle({ x: 0, y: height - 120, width, height: 120, color: TEAL });
  page.drawCircle({ x: width - 80, y: height - 60, size: 24, color: GOLD });
  page.drawText(title, { x: 60, y: height - 80, size: 40, font: fonts.bold, color: rgb(1, 1, 1) });
  lines.forEach((line, i) => {
    page.drawCircle({ x: 72, y: height - 200 - i * 64 + 9, size: 6, color: TEAL });
    page.drawText(line, { x: 96, y: height - 200 - i * 64, size: 28, font: fonts.body, color: INK });
  });
  page.drawText(`Beyond Chronology  |  ${n} / ${total}`, { x: 60, y: 32, size: 16, font: fonts.body, color: MUTED });
}

async function deck() {
  const doc = await PDFDocument.create();
  const fonts = { bold: await doc.embedFont(StandardFonts.HelveticaBold), body: await doc.embedFont(StandardFonts.Helvetica) };
  SLIDES.forEach(([title, lines], i) => bulletPage(doc.addPage([960, 540]), title, lines, fonts, i + 1, SLIDES.length));
  return doc.save();
}

const PARAGRAPH =
  "In the tenth year after the first revelation, the Prophet lost the two people who had stood closest to him. Read the passage carefully and note how the community responded. Mark the places where the narrators differ, and ask why a later historian might arrange the events in a different order from the one you have here.";

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

async function document(title: string, sections: string[], pages: number) {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const body = await doc.embedFont(StandardFonts.TimesRoman);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([595, 842]);
    let y = 780;
    if (p === 0) {
      page.drawText(title, { x: 64, y, size: 26, font: bold, color: TEAL });
      y -= 22;
      page.drawLine({ start: { x: 64, y }, end: { x: 531, y }, thickness: 1, color: GOLD });
      y -= 36;
    }
    for (const heading of sections) {
      if (y < 160) break;
      page.drawText(`${p + 1}.${sections.indexOf(heading) + 1}  ${heading}`, { x: 64, y, size: 15, font: bold, color: INK });
      y -= 24;
      for (const line of wrap(PARAGRAPH, body, 12, 467)) {
        page.drawText(line, { x: 64, y, size: 12, font: body, color: INK });
        y -= 17;
      }
      y -= 18;
    }
    page.drawText(`${p + 1}`, { x: 292, y: 40, size: 10, font: body, color: MUTED });
  }
  return doc.save();
}

async function photo() {
  const star = (x: number, y: number, r: number, fill: string) =>
    `<g transform="translate(${x} ${y})"><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" fill="${fill}"/><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" fill="${fill}" transform="rotate(45)"/></g>`;
  const stars = Array.from({ length: 40 }, (_, i) => star(80 + (i % 10) * 160, 120 + Math.floor(i / 10) * 220, 34, i % 7 === 3 ? "#d49e33" : "#1d6f72")).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#0f5e66"/><g opacity="0.55">${stars}</g><rect x="360" y="320" width="880" height="360" rx="28" fill="#fbf8f1"/><circle cx="520" cy="500" r="90" fill="#d49e33"/><circle cx="548" cy="478" r="80" fill="#fbf8f1"/><rect x="680" y="430" width="440" height="28" rx="14" fill="#1d6f72"/><rect x="680" y="490" width="360" height="22" rx="11" fill="#9fb8b9"/><rect x="680" y="540" width="300" height="22" rx="11" fill="#9fb8b9"/></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

type Sample = { body: Uint8Array; type: string };
let cache: Promise<Record<string, Sample>> | null = null;

async function samples(): Promise<Record<string, Sample>> {
  const [notes, slides, doc, image] = await Promise.all([
    document("Reading notes: the Year of Sorrow", ["Context", "The two losses", "Sources to compare"], 2),
    deck(),
    document("Week 7 handout", ["Before the circle", "Key passages", "Questions to bring", "Further reading"], 3),
    photo(),
  ]);
  const [notesThumb, deckThumb, docThumb, photoThumb] = await Promise.all([pdfThumbnail(notes), pdfThumbnail(slides), pdfThumbnail(doc), imageThumbnail(image)]);
  const png = (bytes: Uint8Array | null): Sample => ({ body: bytes ?? new Uint8Array(), type: "image/png" });
  // "Download marked copy" on the sample submission: the real renderer, the fixture's marks.
  const fixture = submissionFixture(new Date(), "review");
  const marks = (fileId: string): MarkAnnotation[] => fixture.annotations.filter((a) => a.fileId === fileId);
  const photoMarks: MarkAnnotation[] = [
    { page: 1, type: "highlight", x: 0.41, y: 0.41, w: 0.31, h: 0.08, path: null, body: null, color: "gold" },
    { page: 1, type: "pin", x: 0.33, y: 0.4, w: null, h: null, path: null, body: "Mā shāʾ Allāh, the crescent is a lovely touch. Label the valley of Banū Hāshim too.", color: "teal" },
    { page: 1, type: "pen", x: 0.42, y: 0.56, w: null, h: null, path: [[0.42, 0.56], [0.5, 0.58], [0.58, 0.555], [0.66, 0.58]], body: null, color: "rose" },
  ];
  const summary = { task: "Map the boycott years", student: fixture.student.name, rubric: "Got it (level 3 of 4, Built-in (4 levels))", generatedAt: new Date() };
  const fonts = await appMarkFonts();
  const [markedDoc, markedPhoto] = await Promise.all([
    renderMarkedCopy({ source: { kind: "pdf", bytes: doc }, annotations: marks("doc"), summary: { ...summary, filename: "my-worksheet.pdf" }, fonts }),
    renderMarkedCopy({ source: { kind: "image", bytes: image }, annotations: photoMarks, summary: { ...summary, filename: "map-photo.png" }, fonts }),
  ]);
  return {
    "notes.pdf": { body: notes, type: "application/pdf" },
    "deck.pdf": { body: slides, type: "application/pdf" },
    "doc.pdf": { body: doc, type: "application/pdf" },
    "photo.png": { body: image, type: "image/png" },
    "marked-doc.pdf": { body: markedDoc, type: "application/pdf" },
    "marked-photo.pdf": { body: markedPhoto, type: "application/pdf" },
    "thumb-notes.png": png(notesThumb.png),
    "thumb-deck.png": png(deckThumb.png),
    "thumb-doc.png": png(docThumb.png),
    "thumb-photo.png": png(photoThumb),
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  if (process.env.NODE_ENV === "production" && (await getSirahWorkspaceAccess())?.role !== "SUPER_ADMIN") notFound();
  const { name } = await params;
  cache ??= samples();
  const sample = (await cache)[name];
  if (!sample || !sample.body.length) return new Response("Not found.", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(Buffer.from(sample.body), {
    headers: {
      "Content-Type": sample.type,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
