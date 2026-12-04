import type { MushirDoc } from "./types";

/* Lightweight in-repo retrieval: Okapi BM25 over each doc's title, chip label,
 * keywords and body (all but the body weighted up). No vector DB, no network, no cost.
 * Callers pass ONLY the docs this viewer may see, so retrieval can never
 * surface help meant for another role. */

const STOP = new Set(
  "a an and are as at be but by can could do does for from get got have how i i'm im in into is it its me my of on or our please should so that the their them then there this to up was we what when where which who why will with would you your hi hello salam salaam assalamu alaikum about also just like want need know tell show make way thing something anything some any write give help thank thanks".split(" "),
);

/** Lowercase, strip diacritics (ʿaqīdah → aqidah), split, drop stopwords, light stem. */
export function tokenize(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯʻʿʾ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(stem);
}

function stem(t: string): string {
  if (t.length > 5 && t.endsWith("ing")) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith("ed")) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith("es") && !t.endsWith("ses")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

type Indexed = { doc: MushirDoc; tf: Map<string, number>; len: number };

const K1 = 1.2;
const B = 0.75;

function index(doc: MushirDoc): Indexed {
  const head = `${doc.title} ${doc.chip ?? ""}`;
  const tokens = [...tokenize(head), ...tokenize(head), ...tokenize(doc.keywords), ...tokenize(doc.keywords), ...tokenize(doc.body)];
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return { doc, tf, len: tokens.length };
}

export type Scored = { doc: MushirDoc; score: number };

/** Below this a match is noise (one common word); Mushir then says it doesn't know. */
export const MIN_SCORE = 1.5;

export function retrieve(query: string, docs: readonly MushirDoc[], limit = 3): Scored[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !docs.length) return [];
  const indexed = docs.map(index);
  const avg = indexed.reduce((sum, d) => sum + d.len, 0) / indexed.length;
  const df = new Map<string, number>();
  for (const t of terms) df.set(t, indexed.filter((d) => d.tf.has(t)).length);

  // Longer questions must share at least two terms with a doc, so one
  // incidental word ("write me a poem…") can't pass for a match.
  const needed = Math.min(2, Math.ceil(terms.length / 3));
  const scored: Scored[] = indexed.map((d) => {
    let score = 0;
    let matched = 0;
    for (const t of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      matched += 1;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (indexed.length - n + 0.5) / (n + 0.5));
      score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / avg)));
    }
    return { doc: d.doc, score: matched >= needed ? score : 0 };
  });

  return scored
    .filter((s) => s.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
