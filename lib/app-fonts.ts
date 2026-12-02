import { Noto_Naskh_Arabic, Source_Sans_3 } from "next/font/google";

/* Type for the signed-in app shell. Self-hosted by next/font at build time.
 *
 * Source Sans 3 is a humanist variable sans. The latin-ext subset carries the
 * Latin Extended-A and Extended Additional glyphs our transliteration needs
 * (ī ā ū, Ḥ ḥ Ṣ ṣ Ṭ ṭ Ḍ ḍ Ẓ ẓ), so "Sīrah", "Ḥalaqah" and "Salām" render in one
 * face. ʾ and ʿ fall through to the existing "Amiri Marks" subset.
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

export const appArabic = Noto_Naskh_Arabic({
  subsets: ["arabic"],
  weight: ["400", "600", "700"],
  display: "swap",
  preload: false,
  variable: "--app-font-arabic",
  fallback: ["Amiri", "Traditional Arabic", "serif"],
});
