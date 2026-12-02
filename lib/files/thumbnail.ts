import "server-only";
import sharp from "sharp";

/* First-page thumbnails and page counts. Best effort by design: a preview is
 * still READY without a thumbnail, so a rendering problem never blocks it.
 *
 * PDFs render with pdfjs-dist, the same PDF.js version the browser viewer
 * uses (react-pdf pins it), drawing onto @napi-rs/canvas in Node. pdfjs-dist
 * 6 needs Node >= 22.13; on an older runtime this returns no thumbnail. */

export const THUMBNAIL_WIDTH = 480;

type PdfInfo = { pageCount: number | null; png: Uint8Array | null };

export async function pdfThumbnail(bytes: Uint8Array): Promise<PdfInfo> {
  let pageCount: number | null = null;
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // A copy: PDF.js transfers (detaches) the buffer it is given.
    const task = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, enableXfa: false, verbosity: 0 });
    const doc = await task.promise;
    try {
      pageCount = doc.numPages;
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, THUMBNAIL_WIDTH / base.width) });
      const { createCanvas } = await import("@napi-rs/canvas");
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: context as unknown as CanvasRenderingContext2D, viewport }).promise;
      const png = await sharp(canvas.toBuffer("image/png")).png({ compressionLevel: 9 }).toBuffer();
      return { pageCount, png: new Uint8Array(png) };
    } finally {
      await task.destroy();
    }
  } catch (error) {
    console.error("[file-preview] pdf thumbnail skipped", error instanceof Error ? error.name : "error");
    return { pageCount, png: null };
  }
}

export async function imageThumbnail(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const png = await sharp(bytes, { limitInputPixels: 100_000_000 })
      .rotate()
      .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return new Uint8Array(png);
  } catch (error) {
    console.error("[file-preview] image thumbnail skipped", error instanceof Error ? error.name : "error");
    return null;
  }
}
