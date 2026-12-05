/* What a model's raw text becomes before anyone reads it. Pure and
 * client-safe, so the streamed text and the final reply are cleaned by the
 * same rules.
 *
 * The prompt asks the model to answer with a sentinel ALONE when it can't help
 * (NO_ANSWER) or when the question is one of deen (DEFER). Models sometimes
 * break that rule, so the word NO_ANSWER must never reach the reader:
 *   - exactly NO_ANSWER, or a reply that begins with it -> the unknown reply;
 *   - NO_ANSWER somewhere inside a real answer          -> the token is removed. */

export type ModelText = { kind: "defer" } | { kind: "unknown" } | { kind: "answer"; text: string };

const SENTINEL = /[(\[*_`"']*\bNO_ANSWER\b[)\]*_`"']*[.:;,!]?/g;
/** Markdown and punctuation a model may wrap around a sentinel at the start. */
const LEAD = /^[\s*_`"'#>(\[.:-]+/;
const CITATIONS = /\s*\[\d\](?:\s*\[\d\])*/g;

const tidy = (text: string) =>
  text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Classify and clean a finished answer. Citation markers ([1]) are kept here;
 * the caller reads them for sources and then removes them. */
export function interpretModelText(raw: string): ModelText {
  const letters = raw.replace(/[^A-Z_]/g, "");
  // Unchanged: the deferral sentinel only counts when it is the whole reply.
  if (letters === "DEFER") return { kind: "defer" };
  if (letters === "NO_ANSWER" || /^NO_ANSWER\b/.test(raw.replace(LEAD, ""))) return { kind: "unknown" };
  const text = tidy(raw.replace(SENTINEL, ""));
  // Nothing but citations and punctuation left: there was no real answer.
  if (!/[A-Za-z0-9À-￿]/.test(text.replace(CITATIONS, ""))) return { kind: "unknown" };
  return { kind: "answer", text };
}

export const stripCitations = (text: string) => text.replace(CITATIONS, "").replace(/[ \t]+\n/g, "\n").trim();

/** A trailing piece that may still grow into something we hide: the start of a
 * citation ("[" or "[1") or of the sentinel ("NO_ANS"). Held back one chunk. */
const PARTIAL_TAIL = /(?:\s*\[\d?|(?:^|\s)[(\[*_`"']*N(?:O(?:_(?:A(?:N(?:S(?:W(?:E(?:R)?)?)?)?)?)?)?)?)$/;

/** The part of a still-streaming answer that is safe to show: nothing while it
 * could be a sentinel, and never a sentinel, a citation or half of either. */
export function streamingView(raw: string): string {
  const head = raw.replace(LEAD, "");
  // Could still be "NO_ANSWER" or "DEFER" on its own: show nothing yet.
  if (!head || "NO_ANSWER".startsWith(head.trimEnd()) || "DEFER".startsWith(head.trimEnd())) return "";
  if (/^NO_ANSWER\b/.test(head) || /^DEFER\b/.test(head)) return "";
  return tidy(raw.replace(SENTINEL, "").replace(CITATIONS, "").replace(PARTIAL_TAIL, ""));
}
