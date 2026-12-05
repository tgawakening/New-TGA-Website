/* A deliberately small markdown reader for Mushir's answers. Models write
 * **bold**, the odd *emphasis*, `code`, [links](/path) and "- " lists even when
 * asked for plain sentences; this turns those into tokens the panel renders as
 * React elements. It never produces HTML, so nothing in an answer can inject
 * markup. Anything it doesn't understand stays as text, minus stray markers. */

export type MdInline =
  | { t: "text"; v: string }
  | { t: "strong"; c: MdInline[] }
  | { t: "em"; c: MdInline[] }
  | { t: "code"; v: string }
  | { t: "link"; label: string; href: string };

export type MdBlock = { t: "p"; c: MdInline[] } | { t: "ul" | "ol"; items: MdInline[][] };

/** Links Mushir may render: an app path, https, or an email address. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^\/(?!\/)/.test(h)) return h;
  if (/^https:\/\/[^\s]+$/i.test(h)) return h;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(h)) return h;
  return null;
}

// No lookbehind (older Safari can't parse it): emphasis captures the
// character before its asterisk instead, and gives it back as text.
const INLINE = /\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*(.+?)\*\*|__(.+?)__|`([^`\n]+)`|(^|[^\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![\w*])/g;

/** Stray markers a half-finished (streaming) or sloppy answer leaves behind. */
const stray = (text: string) => text.replace(/\*\*|__|`/g, "");

export function parseInline(text: string): MdInline[] {
  const out: MdInline[] = [];
  let at = 0;
  const pushText = (v: string) => {
    const clean = stray(v);
    if (!clean) return;
    const prev = out[out.length - 1];
    if (prev?.t === "text") prev.v += clean;
    else out.push({ t: "text", v: clean });
  };
  for (const m of text.matchAll(INLINE)) {
    pushText(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [, label, href, strong, strongU, code, before, em] = m;
    if (label !== undefined) {
      const safe = safeHref(href);
      if (safe) out.push({ t: "link", label: stray(label), href: safe });
      else pushText(label);
    } else if (strong !== undefined || strongU !== undefined) out.push({ t: "strong", c: parseInline(strong ?? strongU) });
    else if (code !== undefined) out.push({ t: "code", v: code });
    else if (em !== undefined) {
      pushText(before);
      out.push({ t: "em", c: parseInline(em) });
    }
  }
  pushText(text.slice(at));
  return out;
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*\d{1,2}[.)]\s+/;
const HEADING = /^\s*#{1,6}\s+/;

export function parseMarkdown(text: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  for (const chunk of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    let para: string[] = [];
    let list = null as { t: "ul" | "ol"; items: MdInline[][] } | null;
    const flushPara = () => {
      if (para.length) blocks.push({ t: "p", c: parseInline(para.join("\n")) });
      para = [];
    };
    const flushList = () => {
      if (list) blocks.push(list);
      list = null;
    };
    for (const line of chunk.split("\n")) {
      if (!line.trim()) continue;
      const kind = BULLET.test(line) ? "ul" : NUMBERED.test(line) ? "ol" : null;
      if (kind) {
        flushPara();
        if (list?.t !== kind) {
          flushList();
          list = { t: kind, items: [] };
        }
        list.items.push(parseInline(line.replace(kind === "ul" ? BULLET : NUMBERED, "")));
      } else if (HEADING.test(line)) {
        // A heading in a chat bubble is just an emphasised line.
        flushList();
        flushPara();
        blocks.push({ t: "p", c: [{ t: "strong", c: parseInline(line.replace(HEADING, "")) }] });
      } else {
        flushList();
        para.push(line);
      }
    }
    flushList();
    flushPara();
  }
  return blocks;
}

/** Plain text of an answer (for copying): the words, without the markers. */
export function plainText(text: string): string {
  const inline = (c: MdInline[]): string =>
    c.map((n) => (n.t === "text" || n.t === "code" ? n.v : n.t === "link" ? (n.href.startsWith("mailto:") ? n.href.slice(7) : n.label) : inline(n.c))).join("");
  return parseMarkdown(text)
    .map((b) => (b.t === "p" ? inline(b.c) : b.items.map((it, i) => `${b.t === "ol" ? `${i + 1}.` : "-"} ${inline(it)}`).join("\n")))
    .join("\n\n");
}
