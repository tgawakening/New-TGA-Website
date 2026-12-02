/** The PDF.js worker in /public must match the pdfjs-dist version react-pdf uses. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";

test("public/pdf.worker.min.mjs is the pdfjs-dist version react-pdf depends on", () => {
  const require = createRequire(join(process.cwd(), "package.json"));
  const reactPdf = dirname(require.resolve("react-pdf/package.json"));
  const pdfjsRoot = dirname(createRequire(join(reactPdf, "package.json")).resolve("pdfjs-dist/package.json"));
  const version = JSON.parse(readFileSync(join(pdfjsRoot, "package.json"), "utf8")).version as string;
  const worker = readFileSync(join(process.cwd(), "public", "pdf.worker.min.mjs"), "utf8");
  assert.ok(worker.includes(`"${version}"`), `public/pdf.worker.min.mjs is not pdfjs-dist ${version}: run npm run pdf-worker:copy`);
});
