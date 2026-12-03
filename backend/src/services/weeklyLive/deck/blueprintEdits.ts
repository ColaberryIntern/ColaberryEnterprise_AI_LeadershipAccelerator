import { parseBlueprint, type SessionBlueprint } from './deckBlueprint';
import { validateBlueprint } from './validateBlueprint';

/**
 * Reviewed edits on a session blueprint (WL9.6). Pure: no I/O.
 *
 * An edit names one field by its path ("slides.3.headline", "slides.9.follow.bullets.1", "graphic") and its
 * new value. A saved edit is LOCKED: its value is kept beside the blueprint, so a rebuild renders it and
 * "Write a new plan" puts it back on the new plan. Writing a new plan otherwise replaces everything.
 *
 * Why a lock stores the slide's kind: a new plan has new slides. A lock on "slides.3.headline" is put back
 * only when slide 3 of the new plan is the same kind of slide; otherwise it is reported as not placed and
 * kept, so it returns if a later plan lines up again. Nothing is ever dropped silently.
 */
export interface Edit { path: string; value: unknown }
export interface Lock { value: unknown; slideKind?: string }
export type Locks = Record<string, Lock>;

/** Fields that identify a slide or a question; changing them would break what the room already uses. */
const FIXED = new Set(['kind', 'key']);
const MAX_SVG = 200_000;

export class EditError extends Error {
  constructor(message: string, readonly problems: string[] = []) { super(message); this.name = 'ValidationError'; }
}

const parts = (path: string) => path.split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p));

/** The topic graphic shown on slide 1 instead of Ali's photo. Inline SVG only, shown as an image (scripts never run). */
export function checkGraphic(v: unknown): { svg: string; alt: string } | null {
  if (v === null) return null;
  const g = v as { svg?: unknown; alt?: unknown };
  if (!g || typeof g !== 'object' || typeof g.svg !== 'string' || typeof g.alt !== 'string') throw new EditError('The graphic needs an SVG file and a short description.');
  const svg = g.svg.trim(); const alt = g.alt.trim();
  if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg)) throw new EditError('The graphic must be an SVG file.');
  if (svg.length > MAX_SVG) throw new EditError('The graphic is too large (200 KB at most).');
  if (/<script|\son[a-z]+\s*=|javascript:/i.test(svg)) throw new EditError('The graphic cannot contain scripts.');
  if (!alt || alt.length > 160) throw new EditError('Describe the graphic in a few words (160 characters at most).');
  return { svg, alt };
}

/** Apply edits to a copy. Each path must already exist with the same type (text stays text, a number stays a number). */
export function applyEdits(bp: SessionBlueprint, edits: Edit[]): SessionBlueprint {
  const out = JSON.parse(JSON.stringify(bp)) as Record<string, unknown>;
  for (const e of edits) {
    if (e.path === 'graphic') { out.graphic = checkGraphic(e.value); continue; }
    const ps = parts(e.path);
    const last = ps[ps.length - 1];
    if (FIXED.has(String(last)) || ps.some((p) => p === '__proto__' || p === 'constructor' || p === 'prototype')) throw new EditError(`"${e.path}" cannot be edited.`);
    let at: unknown = out;
    for (const p of ps.slice(0, -1)) {
      at = at && typeof at === 'object' && Object.prototype.hasOwnProperty.call(at, p) ? (at as Record<string | number, unknown>)[p] : undefined;
    }
    const holder = at as Record<string | number, unknown> | undefined;
    // Only a field the plan really has: an own key, and in a list only a numeric index (never "length").
    const owns = holder && typeof holder === 'object' && Object.prototype.hasOwnProperty.call(holder, last) && (!Array.isArray(holder) || typeof last === 'number');
    const cur = owns ? holder[last] : undefined;
    if (cur === undefined || (typeof cur !== 'string' && typeof cur !== 'number')) throw new EditError(`"${e.path}" is not a field that can be edited.`);
    if (typeof e.value !== typeof cur) throw new EditError(`"${e.path}" needs ${typeof cur === 'number' ? 'a number' : 'text'}.`);
    holder![last] = typeof e.value === 'string' ? e.value.trim() : e.value;
  }
  return out as unknown as SessionBlueprint;
}

/** Edits applied, then the same contract and rules a written plan must pass. Throws EditError with every problem. */
export function editedBlueprint(bp: SessionBlueprint, edits: Edit[]): SessionBlueprint {
  const next = applyEdits(bp, edits);
  let parsed: SessionBlueprint;
  try { parsed = parseBlueprint(next); } catch (e) { throw new EditError((e as Error).message.replace(/^The session plan came back malformed/, 'That edit does not fit')); }
  const problems = validateBlueprint(parsed);
  if (problems.length) throw new EditError('That edit breaks a rule for the deck.', problems);
  return parsed;
}

/**
 * The edits that turn `before` into `after`: every text or number field of `after` whose value differs from
 * the same path in `before` (fixed keys skipped). Used once to lock hand edits made before WL9.6 existed
 * (the Ep 3 fix of 2026-12-01). Deterministic order: the order fields appear in `after`.
 */
export function differingFields(before: SessionBlueprint, after: SessionBlueprint): Edit[] {
  const out: Edit[] = [];
  const at = (root: unknown, ps: (string | number)[]) => ps.reduce<unknown>((v, p) => (v && typeof v === 'object' ? (v as Record<string | number, unknown>)[p] : undefined), root);
  const walk = (v: unknown, ps: (string | number)[]) => {
    if (typeof v === 'string' || typeof v === 'number') {
      if (!FIXED.has(String(ps[ps.length - 1])) && at(before, ps) !== v) out.push({ path: ps.join('.'), value: v });
      return;
    }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...ps, i]));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'graphic') walk(x, [...ps, k]);
  };
  walk(after, []);
  return out;
}

/** The locks to store for these edits: each keeps its value and, for a slide field, the slide's kind. */
export function locksFor(bp: SessionBlueprint, edits: Edit[]): Locks {
  const out: Locks = {};
  for (const e of edits) {
    const m = /^slides\.(\d+)\./.exec(e.path);
    out[e.path] = m ? { value: e.value, slideKind: bp.slides[Number(m[1])]?.kind } : { value: e.value };
  }
  return out;
}

/**
 * Put locked edits back on a newly written plan. A lock is placed only where the new plan has the same
 * kind of slide at that position and the result still passes every rule; the rest are reported.
 */
export function applyLocks(bp: SessionBlueprint, locks: Locks): { blueprint: SessionBlueprint; placed: string[]; notPlaced: string[] } {
  let cur = bp; const placed: string[] = []; const notPlaced: string[] = [];
  for (const path of Object.keys(locks).sort()) {
    const lock = locks[path];
    const m = /^slides\.(\d+)\./.exec(path);
    if (m && lock.slideKind && cur.slides[Number(m[1])]?.kind !== lock.slideKind) { notPlaced.push(path); continue; }
    try { cur = editedBlueprint(cur, [{ path, value: lock.value }]); placed.push(path); } catch { notPlaced.push(path); }
  }
  return { blueprint: cur, placed, notPlaced };
}
