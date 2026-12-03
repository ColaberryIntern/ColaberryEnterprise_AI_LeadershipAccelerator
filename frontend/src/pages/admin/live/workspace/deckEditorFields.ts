/**
 * The editable fields of a Weekly Live session plan (WL9.6), as flat paths the server's edit route accepts
 * ("slides.3.headline", "slides.9.follow.bullets.1"). Pure, so the editor and its tests share it.
 * The server is the authority: it checks every edit against the plan's contract and rules. This only
 * decides what to show and which values changed.
 */
export interface Field { path: string; label: string; value: string | number; long: boolean }
export interface SlideFields { index: number; heading: string; fields: Field[] }

/** Keys that name a slide or a question; the server refuses edits to them, so they are not shown. */
const HIDDEN = new Set(['kind', 'key', 'answer']);
const LONG = new Set(['body', 'do', 'read', 'text', 'say', 'bullets', 'reveal', 'ask', 'yes', 'no']);
const MAX_DEPTH = 5;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function walk(v: unknown, path: string[], out: Field[]): void {
  if (path.length > MAX_DEPTH) return;
  const last = path[path.length - 1];
  if (typeof v === 'string' || typeof v === 'number') {
    if (HIDDEN.has(last)) return;
    const named = path.slice(2).filter((p) => !/^\d+$/.test(p));
    const n = /^\d+$/.test(last) ? ` ${Number(last) + 1}` : '';
    out.push({ path: path.join('.'), label: cap(named.join(' ')) + n, value: v, long: named.some((p) => LONG.has(p)) || (typeof v === 'string' && v.length > 90) });
    return;
  }
  if (Array.isArray(v)) { v.forEach((x, i) => walk(x, [...path, String(i)], out)); return; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!HIDDEN.has(k)) walk(x, [...path, k], out);
}

/** Every editable text and number on each slide, in slide order. */
export function slideFields(bp: Record<string, unknown>): SlideFields[] {
  const slides = Array.isArray(bp.slides) ? (bp.slides as Record<string, unknown>[]) : [];
  return slides.map((s, index) => {
    const fields: Field[] = [];
    walk(s, ['slides', String(index)], fields);
    return { index, heading: `Slide ${index + 1}: ${String(s.title ?? '')} (${String(s.kind ?? '')})`, fields };
  });
}

/** The plan-level fields: the promise and next week's question and promise. */
export function planFields(bp: Record<string, unknown>): Field[] {
  const out: Field[] = [];
  for (const k of ['promise', 'nextWeek']) if (k in bp) walk(bp[k], [k], out);
  return out.map((f) => ({ ...f, label: f.path === 'promise' ? 'Promise' : cap(f.path.replace('nextWeek.', 'next week ')) }));
}

/** Only the fields whose value changed, as edits. Numbers stay numbers. */
export function changedEdits(fields: Field[], draft: Record<string, string>): { path: string; value: string | number }[] {
  const out: { path: string; value: string | number }[] = [];
  for (const f of fields) {
    const d = draft[f.path];
    if (d === undefined) continue;
    if (typeof f.value === 'number') { const n = Number(d); if (d.trim() !== '' && Number.isInteger(n) && n !== f.value) out.push({ path: f.path, value: n }); continue; }
    if (d.trim() !== f.value.trim()) out.push({ path: f.path, value: d });
  }
  return out;
}

/** "slides.3.headline" as Ali reads it: "Slide 4 headline". */
export function pathLabel(path: string): string {
  if (path === 'graphic') return 'Topic graphic';
  const m = /^slides\.(\d+)\.(.+)$/.exec(path);
  if (!m) return path.replace(/\./g, ' ');
  return `Slide ${Number(m[1]) + 1} ${m[2].split('.').map((p) => (/^\d+$/.test(p) ? String(Number(p) + 1) : p)).join(' ')}`;
}
