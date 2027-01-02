import { z } from 'zod';
import { linesOf, type SolutionPackRow } from './packSchema';

/**
 * What a visitor's browser gets of a pack (SP1.2): the copy the page shows and the try-it form, never the prompt, the
 * hard rules, the never-say / never-ask lists, the FAQs or the acceptance conversations (those are the demo's
 * internals, and showing them would teach a visitor how to argue with it).
 *
 * The "call our sample agency" line shows only when SOLUTION_PACK_SAMPLE_PHONE is set to a phone-shaped value; else
 * it is null and the page hides the line. The number is config, never in the pack or the repo.
 */
export const PublicPackView = z.object({
  slug: z.string(),
  status: z.enum(['draft', 'live']),
  industry: z.string(),
  names: z.object({ card_label: z.string(), card_tag: z.string(), promise: z.string() }).strict(),
  job: z.object({ summary: z.string(), steps: z.array(z.string()) }).strict(),
  try_it_form: z.array(z.object({ key: z.string(), label: z.string(), required: z.boolean(), notes: z.string() }).strict()),
  personas: z.array(z.object({ key: z.string(), name: z.string(), tone: z.string(), voice: z.string(), languages: z.array(z.string()) }).strict()),
  lines: z.array(z.object({ key: z.string(), label: z.string() }).strict()),
  flyer: z.object({ kicker: z.string(), headline: z.string(), steps: z.array(z.string()).length(3), what_you_get: z.array(z.string()), price_line: z.string(), fine_print: z.string() }).strict(),
  sample_phone: z.string().nullable(),
  /** SP1.10: "Call me now" is switched on and can dial (packCall/packCallConfig.ts callsAvailable); false when off. */
  call_available: z.boolean(),
}).strict();
export type PublicPack = z.infer<typeof PublicPackView>;

const PHONE = /^\+?[0-9][0-9 ().-]{6,19}$/;

export function samplePhone(raw: string | undefined = process.env.SOLUTION_PACK_SAMPLE_PHONE): string | null {
  const v = (raw ?? '').trim();
  return PHONE.test(v) ? v : null;
}

export function publicView(p: SolutionPackRow, phone: string | null, callAvailable = false): PublicPack {
  return {
    slug: p.slug, status: p.status, industry: p.industry,
    names: { card_label: p.names.card_label, card_tag: p.names.card_tag, promise: p.names.promise },
    job: { summary: p.job.summary, steps: p.job.steps },
    try_it_form: p.try_it_form,
    personas: p.personas.map((x) => ({ key: x.key, name: x.name, tone: x.tone, voice: x.voice, languages: x.languages })),
    lines: linesOf(p).map((g) => ({ key: g.key, label: g.label })),
    flyer: { kicker: p.flyer.kicker, headline: p.flyer.headline, steps: [...p.flyer.steps], what_you_get: p.flyer.what_you_get, price_line: p.flyer.price_line, fine_print: p.flyer.fine_print },
    sample_phone: phone,
    call_available: callAvailable,
  };
}
