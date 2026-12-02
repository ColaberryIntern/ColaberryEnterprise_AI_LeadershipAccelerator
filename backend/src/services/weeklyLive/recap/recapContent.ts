import { z } from 'zod';

/**
 * The recap's visual overview (WL1.2, WL1.3): what the class covered, as a small structured object that
 * both the recap page and the email render. Ali edits it in the Studio recap panel before sending.
 */
export const RecapSummarySchema = z.object({
  headline: z.string().min(3).max(120),
  intro: z.string().max(400).default(''),
  ideas: z.array(z.object({
    icon: z.string().max(8).default(''),
    title: z.string().min(2).max(80),
    text: z.string().max(240).default(''),
  })).min(1).max(5),
  steps: z.array(z.string().min(2).max(160)).max(6).default([]),
  quote: z.string().max(200).default(''),
  homework: z.string().max(280).default(''),
});
export type RecapSummary = z.infer<typeof RecapSummarySchema>;

/** The plain message an admin sees for a bad next event link (WL9.3). */
export const NEXT_EVENT_URL_MESSAGE = 'The next event link must be an https link on eventbrite.com.';

/** True for eventbrite.com itself or any subdomain (www., events.), never a look-alike such as eventbrite.com.evil.io. */
export function isEventbriteHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'eventbrite.com' || h.endsWith('.eventbrite.com');
}

/** The next event is always an Eventbrite listing (WL9.3), so any other link is refused before it can reach an email. */
export const NextEventUrlSchema = z.string().url().max(500).refine((u) => {
  try { const p = new URL(u); return p.protocol === 'https:' && isEventbriteHost(p.hostname); } catch { return false; }
}, NEXT_EVENT_URL_MESSAGE);

/** A safe default when nothing was drafted yet: the class title and one idea to edit. */
export function defaultSummary(title: string): RecapSummary {
  return {
    headline: title.slice(0, 120) || 'Your class recap',
    intro: 'Thank you for joining the class. Here is what we covered, and your link back to the class page.',
    ideas: [{ icon: '', title: 'Edit this idea in Studio setup before sending', text: '' }],
    steps: [],
    quote: '',
    homework: '',
  };
}

/** Text of the class deck, for drafting the overview: tags, scripts and styles removed, capped. */
export function deckText(kitConfig: unknown, cap = 12000): string {
  const html = (kitConfig as { customDeck?: { html?: string } } | null)?.customDeck?.html;
  if (typeof html !== 'string') return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, cap);
}
