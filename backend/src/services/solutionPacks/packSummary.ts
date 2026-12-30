import { z } from 'zod';
import { untrustedBlock } from '../factory/govUntrustedText';
import { EVERYONE_GROUP, fillVars, linesOf, type SolutionPackInput } from './packSchema';
import type { DemoSettings } from './packDemoSettings';
import { PRICE_PATTERN, visitorBlock, type HistoryItem } from './packDemoPrompt';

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
const value = z.string().trim().max(300);
export const SUMMARY_REPLY = z.object({
  line: z.string().trim().max(40).nullable(),
  fields: z.record(z.string(), value.nullable()),
  callback: value.nullable(),
  notes: z.string().trim().max(600).nullable(),
  urgent: z.boolean(),
}).passthrough();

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
      `Read one front-desk conversation for ${settings.agency} and extract a ready-to-quote summary. Extract only what the caller actually said; never invent or estimate anything.`,
      `Lines: ${lines.map((g) => g.key).join(', ')}.`,
      `Field keys by group:\n${groups}`,
      'Return only a JSON object: {"line": one line key or null, "fields": {field_key: the value they gave, for the "everyone" group and that line only}, "callback": the callback time they agreed or null, "notes": anything else the agent should know (questions they asked, a preferred language) or null, "urgent": true when it was an accident, injury, active loss or claim}.',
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
  const rows: SummaryRow[] = groups.flatMap((g) => g.fields.map((f) => ({ group: g.key, key: f.key, label: f.label, required: f.required, value: safe(r.fields[f.key]) })));
  const missing = rows.filter((x) => x.required && !x.value).map((x) => x.label);
  if (!lineGroup) missing.unshift('line of business');
  const callback = safe(r.callback);
  const name = rows.find((x) => x.key === 'name')?.value ?? 'caller';
  const subject = fillVars(pack.summary.subject_template, { LINE: lineGroup?.label.toLowerCase() ?? 'new', Name: name, time: callback ?? 'time to confirm' });
  return {
    subject, line: lineGroup?.key ?? null, line_label: lineGroup?.label ?? null, rows, missing_required: missing,
    callback, notes: safe(r.notes), urgent: r.urgent, complete: missing.length === 0,
  };
}
