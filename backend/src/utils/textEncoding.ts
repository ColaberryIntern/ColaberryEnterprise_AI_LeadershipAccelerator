/**
 * textEncoding - undo UTF-8 text that was decoded as Latin-1 ("mojibake").
 *
 * The point of damage (found 10 Nov 2026): multer 2 / busboy decode a multipart upload's filename
 * as Latin-1 by default. A browser sends the filename as UTF-8, so every non-ASCII character is
 * stored as its UTF-8 BYTES, one Latin-1 character each. An em-dash (UTF-8 e2 80 94) became
 * "â\u0080\u0094", shown as "â€”"; a file re-uploaded through the same path was damaged a
 * second time ("Ã¢â¬â"). Measured on prod: "Build Day Lab â Your First AI Workflow.pdf"
 * (bytes c3 a2 c2 80 c2 94 where e2 80 94 belongs), in both the filename and the title built
 * from it.
 *
 * The repair is the exact inverse - take the string's code points as bytes and decode them as
 * UTF-8 - and it is applied ONLY when that round trip is clean, so genuine Latin-1 text such as
 * "café" (whose bytes are not valid UTF-8) is never touched.
 */

const MAX_PASSES = 3;

/** One inverse step, or null when `s` is not mojibake (not all <= U+00FF, no high bytes, or invalid UTF-8). */
function undoOnce(s: string): string | null {
  if (!/[\u0080-ÿ]/.test(s) || /[^\u0000-ÿ]/.test(s)) return null;
  const decoded = Buffer.from(s, 'latin1').toString('utf8');
  // U+FFFD = the bytes were not valid UTF-8, so this was real Latin-1 text, not damage.
  if (decoded.includes('�') || decoded === s) return null;
  return decoded;
}

/** Repair text that was decoded as Latin-1 one or more times; anything else is returned unchanged. */
export function repairMojibake(s: string): string;
export function repairMojibake(s: string | null | undefined): string | null | undefined;
export function repairMojibake(s: string | null | undefined): string | null | undefined {
  if (typeof s !== 'string' || !s) return s;
  const whole = undoPasses(s);
  if (whole !== s) return whole;
  // A title can mix clean text (an em-dash we wrote) with a damaged filename, so the whole string
  // is not all <= U+00FF. Repair each run of Latin-1-range characters on its own.
  return s.replace(/[\u0000-ÿ]+/g, undoPasses);
}

/** Up to MAX_PASSES inverse steps; stops at the first step that is not a clean round trip. */
function undoPasses(s: string): string {
  let out = s;
  for (let i = 0; i < MAX_PASSES; i += 1) {
    const next = undoOnce(out);
    if (next === null) break;
    out = next;
  }
  return out;
}

/** The filename a browser actually sent, from multer's Latin-1 `originalname`. */
export function decodeUploadFilename(originalname: string | undefined | null): string | undefined {
  if (!originalname) return originalname ?? undefined;
  return repairMojibake(originalname);
}

/**
 * Decode the HTML entities a third-party title or description actually carries.
 *
 * ── WHY THIS LIVES HERE AND WHY IT IS NEEDED ────────────────────────────────
 *
 * Measured on production 2026-12-02: the Eventbrite-sourced event titles the brain reads come
 * back entity-encoded, e.g. `My Boss Can&#39;t See That`. Nothing in the brain decoded them, and
 * nothing had to while those titles only ever reached an HTML page, where the browser decodes
 * them for free. They now reach Maya's PLAIN TEXT email bodies, where a browser never runs, so
 * the entity would arrive at a real person verbatim.
 *
 * This is the same class of defect as `repairMojibake` above - text correct in one encoding and
 * wrong in the surface it is finally rendered in - which is why it is a neighbour rather than a
 * new module.
 *
 * ── SINGLE LEFT-TO-RIGHT PASS, ON PURPOSE ───────────────────────────────────
 *
 * One pass, so `&amp;#39;` decodes to the literal text `&#39;` rather than to an apostrophe. A
 * repeated pass would "helpfully" decode text that was deliberately double-encoded, which is how
 * an entity decoder becomes an injection vector. Unknown entities are left exactly as they are:
 * mangling `&foo;` into something else would be inventing content.
 *
 * ── DASHES ARE NORMALISED, NOT DECODED ──────────────────────────────────────
 *
 * `&mdash;` and `&ndash;` decode to " - ", not to an em or en dash. Outbound copy in this repo may
 * not contain either character, and the preflight that enforces that scans the body we compose -
 * so a dash arriving from a third-party event title would fail the send rather than be caught
 * here. Normalising at the decode boundary keeps that rule true for text we did not write.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"',
  hellip: '...', mdash: ' - ', ndash: ' - ',
});

/** Code points that must never survive into outbound copy, mapped to what replaces them. */
const CODEPOINT_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  0x2014: ' - ', 0x2013: ' - ', 0x00a0: ' ',
});

export function decodeHtmlEntities(s: string): string;
export function decodeHtmlEntities(s: string | null | undefined): string | null | undefined;
export function decodeHtmlEntities(s: string | null | undefined): string | null | undefined {
  if (typeof s !== 'string' || !s) return s;
  return s.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/g, (whole, body: string) => {
    if (body[0] !== '#') {
      const named = NAMED_ENTITIES[body.toLowerCase()];
      return named === undefined ? whole : named;
    }
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
    // Surrogate halves are not characters; emitting one produces a lone surrogate.
    if (code >= 0xd800 && code <= 0xdfff) return whole;
    const override = CODEPOINT_OVERRIDES[code];
    if (override !== undefined) return override;
    try { return String.fromCodePoint(code); } catch { return whole; }
  });
}
