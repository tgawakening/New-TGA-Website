// Copies PDF.js's worker into /public so the viewer can load it from our own
// origin. The worker MUST be the exact pdfjs-dist version react-pdf uses:
// re-run `npm run pdf-worker:copy` after every react-pdf / pdfjs-dist upgrade
// (npm run test:file-preview fails if they drift apart).
import { copyFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const reactPdf = dirname(require.resolve("react-pdf/package.json"));
const pdfjsRoot = dirname(createRequire(join(reactPdf, "package.json")).resolve("pdfjs-dist/package.json"));
const { version } = JSON.parse(readFileSync(join(pdfjsRoot, "package.json"), "utf8"));
copyFileSync(join(pdfjsRoot, "build", "pdf.worker.min.mjs"), join(process.cwd(), "public", "pdf.worker.min.mjs"));
console.log(`Copied pdf.worker.min.mjs (pdfjs-dist ${version}) to public/.`);
