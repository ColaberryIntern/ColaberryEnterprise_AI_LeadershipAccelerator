import { z } from 'zod';
import { linesOf, type SolutionPackInput, type TryItKey } from './packSchema';

/**
 * The try-it form (SP1.2): what the visitor types before the demo starts, and the settings the demo then runs on.
 *
 * TRY_IT_BODY is the fixed shape the page sends (every key the page can render); the pack's own try_it_form decides
 * which of them are required, and the lines and personas must be ones this pack has. Values become prompt variables
 * ({Agency}, {AgentFirstName}, {City}), so cleanText keeps them to one short line of letters, digits and ordinary
 * punctuation: no braces, no newlines, no markup. That bounds what a crafted "agency name" can say to the model to a
 * short phrase, and the whole settings block is still fenced as untrusted text in the prompt.
 *
 * summary_email is stored with the demo (purged with it after 30 days) and NOT emailed in Release 1: a public form
 * that sends mail to any typed address is an abuse risk. TODO(SP R2): send the summary to a verified address only.
 */
export const LIMITS = { agency: 100, agent_first_name: 60, website: 300, city: 80, office_hours: 160 } as const;

const blankToUndefined = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess(blankToUndefined, s.optional());

export const TRY_IT_BODY = z.object({
  agency: opt(z.string().trim().max(LIMITS.agency)),
  agent_first_name: opt(z.string().trim().max(LIMITS.agent_first_name)),
  website: opt(z.string().trim().max(LIMITS.website)),
  city: opt(z.string().trim().max(LIMITS.city)),
  office_hours: opt(z.string().trim().max(LIMITS.office_hours)),
  lines: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(10).default([]),
  persona: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  summary_email: opt(z.string().trim().toLowerCase().email().max(255)),
}).strict();
export type TryItBody = z.infer<typeof TRY_IT_BODY>;

export const DEMO_SETTINGS = z.object({
  agency: z.string(),
  agent_first_name: z.string(),
  website: z.string().nullable(),
  city: z.string(),
  office_hours: z.string().nullable(),
  office_hours_source: z.enum(['form', 'site']).nullable(),
  lines: z.array(z.string()),
  persona: z.string(),
  summary_email: z.string().nullable(),
}).strict();
export type DemoSettings = z.infer<typeof DEMO_SETTINGS>;

/** One short line: letters, digits, spaces and & ' . , ( ) - / : only. */
export function cleanText(raw: string | undefined, max: number): string {
  return String(raw ?? '').replace(/[^\p{L}\p{N} &'.,()\-/:]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export type SettingsResult = { ok: true; settings: DemoSettings } | { ok: false; missing: TryItKey[]; problem: string };

/** The visitor's form as demo settings for this pack, or what is missing. Pure. */
export function settingsFor(pack: Pick<SolutionPackInput, 'try_it_form' | 'personas' | 'intake_groups'>, body: TryItBody): SettingsResult {
  const values: Record<TryItKey, string> = {
    agency: cleanText(body.agency, LIMITS.agency),
    agent_first_name: cleanText(body.agent_first_name, LIMITS.agent_first_name),
    website: (body.website ?? '').trim(),
    city: cleanText(body.city, LIMITS.city),
    office_hours: cleanText(body.office_hours, LIMITS.office_hours),
    lines: body.lines.join(','),
    persona: body.persona,
    summary_email: body.summary_email ?? '',
  };
  const missing = pack.try_it_form.filter((f) => f.required && !values[f.key]).map((f) => f.key);
  if (missing.length) return { ok: false, missing, problem: 'Fill in the required fields.' };
  if (!pack.personas.some((p) => p.key === body.persona)) return { ok: false, missing: ['persona'], problem: 'Pick one of the voices.' };
  const known = new Set(linesOf(pack).map((g) => g.key));
  if (body.lines.some((l) => !known.has(l))) return { ok: false, missing: ['lines'], problem: 'Pick lines from the list.' };
  return {
    ok: true,
    settings: {
      agency: values.agency, agent_first_name: values.agent_first_name, website: values.website || null, city: values.city,
      office_hours: values.office_hours || null, office_hours_source: values.office_hours ? 'form' : null,
      lines: [...new Set(body.lines)], persona: body.persona, summary_email: body.summary_email ?? null,
    },
  };
}
