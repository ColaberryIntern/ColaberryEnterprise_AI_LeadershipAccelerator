import { industryById, opportunityByKey } from './expressLibrary';

/**
 * Plain-English labels for the card performance page (pure, no I/O). The tap-name mapping is the one Ali's first
 * report used (scratch card_report.py ACTION / TILE), extended to every name in connectEvents.TAP_NAMES so the page
 * never shows a raw snake_case name. A null label is a tap that says nothing about intent (closing a sheet, going back).
 */
export const ACTION_LABELS: Readonly<Record<string, string | null>> = {
  answer_sent: 'Answered "What could AI do for your business?"',
  sample_chip: 'Tried a sample answer',
  opportunity_open: 'Opened an AI idea for their business',
  other_opportunities: 'Looked at more ideas',
  watch_run: 'Watched the AI agent run',
  run_approve: "Approved the agent's run",
  blueprint_get: 'Took the build plan',
  blueprint_saved: 'Saved the build plan',
  exchange_open: 'Opened "Exchange" (swap details)',
  exchange_sent: 'Shared their details',
  save_contact: "Saved Ali's contact",
  linkedin_open: "Opened Ali's LinkedIn",
  qr_share_open: 'Opened "Share my QR code"',
  website_open: 'Opened the company website',
  build_with_ali: 'Clicked "Build with Ali"',
  tile_open: 'Opened a help tile',
  offering_action: 'Clicked an offer',
  partner_open: 'Opened "Partner with me"',
  custom_problem: 'Typed their own problem',
  slider_change: 'Used the savings calculator',
  unit_switch: 'Used the savings calculator',
  copy_link: 'Copied the private link',
  story_open: 'Read a customer story',
  signup_sent: 'Signed up',
  // SP1.2: server-recorded Solution Pack demo events (solutionPacks/packDemoStore.ts).
  pack_demo_started: 'Tried a Solution Pack demo',
  pack_demo_message: 'Chatted with the Solution Pack demo',
  pack_demo_summary: 'Saw the ready-to-quote summary',
  pack_lead_shared: 'Shared details after the demo',
  // SP2.1: a visitor opened a Solution Pack from the card (target = the pack slug).
  pack_option_open: 'Opened a Solution Pack on the card',
  sheet_close: null,
  back: null,
};

export const TILE_LABELS: Readonly<Record<string, string>> = {
  business: 'AI for your business', fde: 'Become an FDE', speak: 'Book me to speak', train: 'Train your team',
  built: "See what we've built", partner: 'Partner with me',
};

/** "change_order_capture" -> "Change order capture". */
export function humanize(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

export interface TapFact { name: string; target: string | null }

/** One tap's label, or null when it says nothing about intent. Unknown names are humanized, never shown raw. */
export function actionLabel(tap: TapFact): string | null {
  if (tap.name === 'tile_open') {
    const t = tap.target ?? '';
    return `Opened "${TILE_LABELS[t] ?? (t ? humanize(t) : 'a help tile')}"`;
  }
  if (Object.prototype.hasOwnProperty.call(ACTION_LABELS, tap.name)) return ACTION_LABELS[tap.name];
  return humanize(tap.name) || null;
}

/** A visit's actions in the order first done, each once. */
export function actionsOf(taps: readonly TapFact[]): string[] {
  const seen: string[] = [];
  for (const t of taps) {
    const label = actionLabel(t);
    if (label && !seen.includes(label)) seen.push(label);
  }
  return seen;
}

const SLUG = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const GENERAL = 'general';

/** An industry id the page can show: a slug, not the library's catch-all "general". */
export function cleanIndustry(id: string | null | undefined): string | null {
  const v = typeof id === 'string' ? id.trim().toLowerCase() : '';
  return v && v !== GENERAL && SLUG.test(v) ? v : null;
}

/** The industry part of an opportunity key: "construction.change_order_capture" -> "construction". */
export function industryOfKey(key: string | null | undefined): string | null {
  if (typeof key !== 'string' || !key.includes('.')) return null;
  return cleanIndustry(key.split('.')[0]);
}

/** A visit's industry: what the AI interview recorded (profile.industry_id), else the idea they picked. */
export function industryOfSession(s: { profile_industry: string | null; selected_key: string | null }): string | null {
  return cleanIndustry(s.profile_industry) ?? industryOfKey(s.selected_key);
}

export function industryLabel(id: string): string {
  return id === GENERAL ? humanize(id) : industryById(id)?.name ?? humanize(id);
}

/** "construction.change_order_capture" -> "Change order capture (Construction)". */
export function ideaLabel(key: string): string {
  const title = opportunityByKey(key)?.title ?? humanize(key.includes('.') ? key.slice(key.indexOf('.') + 1) : key);
  const industry = industryOfKey(key);
  return industry ? `${title} (${industryLabel(industry)})` : title;
}

/** Our own addresses: contacts with these domains are test entries and stay out of every live number. */
export const INTERNAL_DOMAINS: readonly string[] = ['colaberry.com', 'colaberry.ai'];

export function isInternalDomain(domain: string | null | undefined): boolean {
  const d = typeof domain === 'string' ? domain.trim().toLowerCase() : '';
  return INTERNAL_DOMAINS.some((x) => d === x || d.endsWith(`.${x}`));
}
