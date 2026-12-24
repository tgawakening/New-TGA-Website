import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".claude/**",
    ".hallmark/**",
    ".monthly-plan-verification/**",
    ".next/**",
    // Copied from pdfjs-dist at build time (scripts/copy-pdf-worker.mjs), not ours.
    "public/pdf.worker.min.mjs",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
