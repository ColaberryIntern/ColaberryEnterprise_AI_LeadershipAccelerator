import { z } from 'zod';
import { untrustedBlock } from '../factory/govUntrustedText';
import { EVERYONE_GROUP, fillVars, linesOf, type SolutionPackInput } from './packSchema';
import type { DemoSettings } from './packDemoSettings';
import { PRICE_PATTERN, URGENT_WHEN, visitorBlock, type HistoryItem } from './packDemoPrompt';

/**
 * The ready-to-quote summary at the end of a demo (SP1.2). Shown on screen; NOT emailed in Release 1 (see
 * packDemoSettings.ts). PURE: the model call happens in packDemo.ts.
 *
 * The model only extracts: which line the caller wants and the intake values they actually said, keyed by the pack's
 * own field keys. Everything else is deterministic here: the subject comes from the pack's subject_template, labels
 * and required marks from the intake groups, and "complete" means every required field of "everyone" and of the line
 * has a value. A value that looks like a price, or like a restricted number (SSN shape), is dropped, never shown.
 * Unknown keys from the model are ignored, so it cannot add fields the pack does not define.
 */
const SSN_SHAPE = /\b\d{3}-?\d{2}-?\d{4}\b/;
const MAX_VALUE = 300;
/**
 * One field value as text. The model gives several drivers or vehicles as an array of objects about half the time
 * (seen in the insurance acceptance run, 2026-12-30), and a strict string schema threw the whole summary away. So any
 * JSON value is accepted and flattened: arrays join with "; ", objects join their values with spaces. Pure.
 */
export function toText(v: unknown, depth = 0): string | null {
  if (v === null || v === undefined || depth > 3) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => toText(x, depth + 1)).filter(Boolean).join('; ') || null;
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).map((x) => toText(x, depth + 1)).filter(Boolean).join(' ') || null;
  return null;
}
export const SUMMARY_REPLY = z.object({
  line: z.string().trim().max(40).nullable(),
  fields: z.record(z.string(), z.unknown()).transform((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, toText(v)?.slice(0, MAX_VALUE) ?? null]))),
  // callback, notes and urgent are as forgiving as fields (property management acceptance run, 2026-12-31): about one
  // summary in four sent the caller's name, phone and email as a notes OBJECT, and a strict string threw the whole
  // summary away. A notes object's keys are kept as a fallback for intake fields (notesFields below).
  callback: z.unknown().transform((v) => toText(v)?.slice(0, MAX_VALUE) ?? null),
  notes: z.unknown(),
  urgent: z.unknown().transform((v) => v === true),
}).passthrough();

/** A notes object's string-able values by key, so a field the model filed under notes still counts. Pure. */
export function notesFields(notes: unknown): Record<string, string | null> {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return {};
  return Object.fromEntries(Object.entries(notes as Record<string, unknown>).map(([k, v]) => [k, toText(v)?.slice(0, MAX_VALUE) ?? null]));
}

export interface SummaryRow { group: string; key: string; label: string; required: boolean; value: string | null }
export interface DemoSummary {
  subject: string;
  line: string | null;
  line_label: string | null;
  rows: SummaryRow[];
  missing_required: string[];
  callback: string | null;
  notes: string | null;
  urgent: boolean;
  complete: boolean;
}

export type SummaryPack = Pick<SolutionPackInput, 'intake_groups' | 'summary'>;

export function summaryPrompt(pack: SummaryPack, settings: DemoSettings, history: readonly HistoryItem[], nonce?: string): { system: string; user: string } {
  const lines = linesOf(pack);
  const groups = pack.intake_groups.map((g) => `${g.key}: ${g.fields.map((f) => `${f.key} (${f.label})`).join(', ')}`).join('\n');
  const { rule, block } = untrustedBlock(visitorBlock(history, '(end of conversation)'), nonce);
  return {
    system: [
      `Read one front-desk conversation for ${settings.agency} and extract a summary the team can act on. Extract only what the caller actually said; never invent or estimate anything.`,
      `Lines: ${lines.map((g) => g.key).join(', ')}.`,
      `Field keys by group:\n${groups}`,
      `Return only a JSON object: {"line": one line key or null, "fields": {field_key: the value they gave as one plain string (several drivers or vehicles joined with "; "), always every "everyone" field they gave (name, phone and the rest) plus that line's fields only},"callback": the callback time they agreed or null, "notes": one plain string with anything else the agent should know (questions they asked, a preferred language) or null, "urgent": true when ${URGENT_WHEN}}.`,
      rule,
    ].join('\n\n'),
    user: block,
  };
}

const safe = (v: string | null | undefined): string | null => {
  const s = (v ?? '').trim();
  if (!s || PRICE_PATTERN.test(s) || SSN_SHAPE.test(s)) return null;
  return s;
};

/** The summary the visitor sees, or null when the reply is unusable. Pure. */
export function acceptSummary(raw: string | null, pack: SummaryPack): DemoSummary | null {
  if (!raw) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  const parsed = SUMMARY_REPLY.safeParse(json);
  if (!parsed.success) return null;
  const r = parsed.data;
  const lineGroup = linesOf(pack).find((g) => g.key === r.line) ?? null;
  const groups = [...pack.intake_groups.filter((g) => g.key === EVERYONE_GROUP), ...(lineGroup ? [lineGroup] : [])];
  const callback = safe(r.callback);
  const fromNotes = notesFields(r.notes);
  // The reply has its own slots for the line and the callback, and the model fills those rather than an intake field
  // of the same meaning (acceptance run 2026-12-30), so a pack's `line` / `callback_time` field reads from them. The
  // model also keys a value by the field's label now and then; that counts too.
  const slot = (key: string): string | null => (key === 'line' ? lineGroup?.label ?? null : key === 'callback_time' ? callback : null);
  const rows: SummaryRow[] = groups.flatMap((g) => g.fields.map((f) => ({
    group: g.key, key: f.key, label: f.label, required: f.required, value: safe(r.fields[f.key] ?? r.fields[f.label] ?? fromNotes[f.key]) ?? slot(f.key),
  })));
  const missing = rows.filter((x) => x.required && !x.value).map((x) => x.label);
  if (!lineGroup) missing.unshift('line of business');
  const name = rows.find((x) => x.key === 'name')?.value ?? 'caller';
  const subject = fillVars(pack.summary.subject_template, { LINE: lineGroup?.label.toLowerCase() ?? 'new', Name: name, time: callback ?? 'time to confirm' });
  return {
    subject, line: lineGroup?.key ?? null, line_label: lineGroup?.label ?? null, rows, missing_required: missing,
    callback, notes: safe(toText(r.notes)?.slice(0, 600)), urgent: r.urgent, complete: missing.length === 0,
  };
}
