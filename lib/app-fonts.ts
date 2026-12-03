import { Noto_Naskh_Arabic, Source_Sans_3, Source_Serif_4 } from "next/font/google";

/* Type for the signed-in app. Self-hosted by next/font at build time.
 *
 * Source Serif 4 (display) and Source Sans 3 (UI and body) are one designed
 * family: the serif sets headings with an editorial, confident voice, the
 * humanist sans carries everything a person reads and taps. Both use the
 * latin-ext subset for the Latin Extended-A and Extended Additional glyphs
 * our transliteration needs (ī ā ū, Ḥ ḥ Ṣ ṣ Ṭ ṭ Ḍ ḍ Ẓ ẓ), so "Sīrah", "Ḥalaqah"
 * and "Salām" render in one face. ʾ and ʿ fall through to "Amiri Marks".
 *
 * The serif carries its optical-size axis so large headings get the finer
 * display cut automatically (font-optical-sizing: auto).
 *
 * Noto Naskh Arabic is the companion for Arabic spans (dir="rtl" lang="ar").
 * It is not preloaded: it downloads only when Arabic text is on the page. */

export const appSans = Source_Sans_3({
  subsets: ["latin", "latin-ext"],
  weight: "variable",
  display: "swap",
  variable: "--app-font-ui",
  fallback: ["ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"],
});

export const appSerif = Source_Serif_4({
  subsets: ["latin", "latin-ext"],
  weight: "variable",
  style: ["normal", "italic"],
  axes: ["opsz"],
  display: "swap",
  variable: "--app-font-display",
  fallback: ["Georgia", "Times New Roman", "serif"],
});

export const appArabic = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: false,
  variable: "--app-font-arabic",
  fallback: ["Amiri", "Traditional Arabic", "serif"],
});
