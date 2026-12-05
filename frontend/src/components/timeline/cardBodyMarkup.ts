/**
 * cardBodyMarkup -- PURE parsing for an author-written card body. No JSX, no React, so the whole
 * decision is unit-testable and this module stays dependency-free.
 *
 * WHY THIS EXISTS (RI-2, reported by a student)
 * An announcement's description came out wrong in three ways at once, and all three were the same
 * underlying gap: the body was rendered as a bare text node.
 *
 *   (a) In the feed the text ran together, while the opened card showed the line breaks correctly.
 *       `<p>{description}</p>` with the default `white-space` collapses every newline; the drawer's
 *       `.tld-desc` had `white-space: pre-line` and so looked right. One CSS property apart.
 *   (b) Bold, lists and links did nothing -- in EITHER surface. Nothing parsed them.
 *
 * AND IT WAS ALREADY TRUE OF COMMUNITY POSTS, which is why this lives here rather than in a
 * one-off announcement renderer. A student's post renders through `RichText` in /community (where
 * its links ARE links) and through `RitualBody` on the Today tile and thread drawer (where they
 * were not). `RitualBody`'s own docblock says it exists so the tile and the drawer cannot drift --
 * true, and both had drifted from /community instead. One parser underneath all of them is the
 * only arrangement where that cannot happen again.
 *
 * SAFETY. Nothing here emits HTML. The parser returns typed data and the renderer builds React
 * elements from it, so the only markup that ever reaches the DOM is the elements the renderer
 * constructs. `dangerouslySetInnerHTML` is not used, and an author-written body therefore cannot
 * inject markup -- which matters because these bodies are written in an admin textarea and read by
 * every student in the program.
 *
 * WHAT IS DELIBERATELY NOT SUPPORTED. This is not Markdown. Headings, tables, images, code fences,
 * blockquotes and nested lists are all absent, because the ask was "bold, lists and links" and a
 * full Markdown pipeline would (1) pull `react-markdown` into the timeline bundle, (2) give authors
 * a vocabulary nobody documented, and (3) start interpreting characters that read as literal text
 * today -- a `#` or a `|` in an existing description would silently change meaning. Adding a
 * feature here should be a decision, not a side effect.
 */
import { linkify, BodySegment } from '../../pages/portal/community/communityUtils';

/** A run of inline content: plain text, a link, or either of those in bold. */
export type InlineSegment = BodySegment & { bold?: boolean };

/**
 * One block of a body. `para` keeps its newlines (the renderer sets `pre-wrap`), because a
 * paragraph the author typed across three lines is three lines.
 */
export type BodyBlock =
  | { kind: 'para'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] };

/** `- item`, `* item` or `• item`. The bullet itself is dropped; the marker becomes the <li>. */
const UL_RE = /^\s{0,3}[-*•]\s+(.*)$/;
/** `1. item` / `1) item`. The author's numbers are dropped -- <ol> supplies them. */
const OL_RE = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;

/**
 * PURE -- split a body into paragraph and list blocks.
 *
 * A list is recognized from consecutive marker lines, so a lone "-" inside a sentence is left
 * alone and a list interrupted by prose becomes two lists. An empty item (`-` with nothing after
 * it) is not a list line: it is far more likely to be a horizontal rule somebody typed, or a
 * dangling character, than an intentionally blank bullet.
 */
export function splitBodyBlocks(body: string | null | undefined): BodyBlock[] {
  const text = typeof body === 'string' ? body : '';
  if (!text.trim()) return [];

  const blocks: BodyBlock[] = [];
  let para: string[] = [];
  let items: string[] = [];
  let listKind: 'ul' | 'ol' | null = null;

  const flushPara = () => {
    // Trailing blank lines are structure, not content: they separated the paragraph from what
    // follows, and keeping them would render as dead vertical space.
    const joined = para.join('\n').replace(/\s+$/, '');
    if (joined.trim()) blocks.push({ kind: 'para', text: joined });
    para = [];
  };
  const flushList = () => {
    if (listKind && items.length) blocks.push({ kind: listKind, items });
    items = [];
    listKind = null;
  };

  for (const line of text.split(/\r?\n/)) {
    const ul = UL_RE.exec(line);
    const ol = ul ? null : OL_RE.exec(line);
    const kind: 'ul' | 'ol' | null = ul ? 'ul' : ol ? 'ol' : null;
    const item = (ul?.[1] ?? ol?.[1] ?? '').trim();

    if (kind && item) {
      // A list begins: whatever prose preceded it is its own block.
      if (!listKind) flushPara();
      // A change of marker starts a new list rather than mixing bullets into a numbered list.
      else if (listKind !== kind) flushList();
      listKind = kind;
      items.push(item);
      continue;
    }

    // Not a list line. A blank line inside a list ends it; prose after a list ends it too.
    if (listKind) flushList();
    para.push(line);
    if (!line.trim()) flushPara();
  }
  flushList();
  flushPara();
  return blocks;
}

/** `**bold**`. Non-greedy, and an empty `****` is left as literal text rather than an empty tag. */
const BOLD_RE = /\*\*(.+?)\*\*/g;

/**
 * PURE -- split one run of text into inline segments, with links and bold resolved.
 *
 * ORDER MATTERS AND IS DELIBERATE: links are found first, then bold is applied inside the text
 * segments only. Doing it the other way round would let a `**` inside a URL's query string split
 * the URL in half, and would make a link's own characters eligible for emphasis markers.
 */
export function parseInlineMarkup(text: string | null | undefined): InlineSegment[] {
  const raw = typeof text === 'string' ? text : '';
  if (!raw) return [];

  const out: InlineSegment[] = [];
  for (const seg of linkify(raw)) {
    if (seg.kind !== 'text') {
      // A link is atomic. Bold markers immediately around it still apply, but they are handled by
      // the surrounding text segments, not by cutting into the href.
      out.push(seg);
      continue;
    }
    BOLD_RE.lastIndex = 0;
    let cursor = 0;
    let m: RegExpExecArray | null;
    while ((m = BOLD_RE.exec(seg.value)) !== null) {
      if (m.index > cursor) out.push({ kind: 'text', value: seg.value.slice(cursor, m.index) });
      out.push({ kind: 'text', value: m[1], bold: true });
      cursor = m.index + m[0].length;
    }
    if (cursor < seg.value.length) out.push({ kind: 'text', value: seg.value.slice(cursor) });
  }
  // A body with no markup must yield exactly what it did before: one text segment, one text node.
  return out.length ? out : [{ kind: 'text', value: raw }];
}

/**
 * PURE -- true when a body carries nothing this module would render differently from a plain text
 * node. Lets a caller keep its existing simple markup for the overwhelmingly common case.
 */
export function isPlainBody(body: string | null | undefined): boolean {
  const text = typeof body === 'string' ? body : '';
  if (!text) return true;
  const blocks = splitBodyBlocks(text);
  if (blocks.some((b) => b.kind !== 'para')) return false;
  if (BOLD_RE.test(text)) { BOLD_RE.lastIndex = 0; return false; }
  BOLD_RE.lastIndex = 0;
  return linkify(text).every((s) => s.kind === 'text');
}
