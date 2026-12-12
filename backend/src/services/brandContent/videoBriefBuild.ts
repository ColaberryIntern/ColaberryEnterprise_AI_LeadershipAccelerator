import { createHash } from 'crypto';
import { addDays } from './zonedTime';
import type { Host, VideoFormat, VideoPick } from './series';

/**
 * Turns one picked video slot into a producer brief (BE6.1, BCE-39). Pure and deterministic: no AI call, no clock.
 *
 * Where the words come from, in order:
 *   - This Week in AI: Short C of the Weekly Live Shorts plan (its title, its stories and their proof links, its
 *     ending). The brief points at that plan; it never makes a second one.
 *   - Any other slot: the business framing the drafter stored on the slot's post (problem, who has it, what the agent
 *     does, what a person keeps), else the idea the planner placed in the slot.
 * A slot with neither yields no brief (`null`, with why), because a brief with nothing in it only wastes a producer.
 *
 * Avatar briefs (BCE-41): status starts 'waiting_on_ali' and carries the disclosure line; only Ali's approval of this
 * exact script releases it (videoBriefs.ts). A script that names a topic the avatar never covers is still written, so
 * Ali sees it, but approval refuses it until the script changes.
 */

export interface ShortCRef {
  session_id: string;
  session_date: string;
  title: string;
  ending: string;
  stories: Array<{ label: string; kind: string; url: string | null }>;
}

export interface SlotSource {
  slot_id: string | null;
  idea: { title: string; body: string; source: string; source_ref: string | null } | null;
  framing: { business_problem?: string; who_has_it?: string; agent_does?: string; person_keeps?: string } | null;
}

export interface BriefContext {
  ctas: Record<string, { text?: string } | undefined>;
  disclosure_line: string;
  blocked_topics: readonly string[];
  short_c: ShortCRef | null;
}

export type BriefStatus = 'waiting_on_ali' | 'ready' | 'delivered' | 'published' | 'cancelled';

export interface BriefDraft {
  slot_id: string | null;
  local_date: string;
  slot_key: string;
  series_key: string;
  series_name: string;
  host: Host;
  format: VideoFormat;
  script_kind: 'script' | 'outline';
  script: string;
  script_hash: string;
  hook: string;
  on_screen_text: string[];
  length_s_min: number;
  length_s_max: number;
  aspect_ratio: '9:16' | '16:9';
  next_step: string;
  source_links: string[];
  due_date: string;
  disclosure_line: string | null;
  blocked_topics: string[];
  status: BriefStatus;
}

export const DEFAULT_DISCLOSURE = 'Presented by my AI avatar.';
/** Producers get the brief by the day before the video goes out (logged assumption, BE6.1). */
export const DUE_DAYS_BEFORE = 1;

export const scriptHash = (script: string): string => createHash('sha256').update(script.replace(/\r\n/g, '\n').trim(), 'utf8').digest('hex');

const clean = (s: string | undefined | null): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** The avatar's blocked topics named in this text (whole words, any case). */
export function blockedTopicsIn(text: string, topics: readonly string[]): string[] {
  return topics.filter((t) => t.trim() && new RegExp(`\\b${t.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'i').test(text));
}

function ctaKey(pick: VideoPick): string {
  const c = pick.series.cta;
  if (c === 'by_clip' || c === 'either') return pick.cta_audience && pick.cta_audience !== 'none' ? pick.cta_audience : 'business';
  return c;
}

function nextStep(pick: VideoPick, ctx: BriefContext): string {
  const key = ctaKey(pick);
  return clean(ctx.ctas[key]?.text) || 'No next step: the program has no call to action for this series.';
}

function fromShortC(c: ShortCRef, next: string): { hook: string; script: string; links: string[]; screen: string[] } {
  const lines = [`This Week in AI. ${clean(c.title)}`];
  c.stories.forEach((s, i) => lines.push(`${i + 1}. ${clean(s.label)}${s.kind ? ` (${s.kind})` : ''}`));
  lines.push(`The turn: ${clean(c.ending)}`, `Next step: ${next}`);
  return {
    hook: clean(c.title),
    script: lines.join('\n'),
    links: c.stories.map((s) => s.url).filter((u): u is string => !!u),
    screen: c.stories.map((s) => clean(s.label)).filter(Boolean).slice(0, 4),
  };
}

function fromSlot(src: SlotSource, next: string): { hook: string; script: string; links: string[]; screen: string[] } | null {
  const f = src.framing;
  const problem = clean(f?.business_problem) || clean(src.idea?.title);
  if (!problem) return null;
  const parts = [
    `Problem: ${problem}`,
    ...(clean(f?.who_has_it) ? [`Who has it: ${clean(f?.who_has_it)}`] : []),
    ...(clean(f?.agent_does) ? [`The agent does: ${clean(f?.agent_does)}`] : []),
    ...(clean(f?.person_keeps) ? [`A person keeps: ${clean(f?.person_keeps)}`] : []),
    ...(!f && clean(src.idea?.body) ? [`From the idea: ${clean(src.idea?.body).slice(0, 600)}`] : []),
    `Next step: ${next}`,
  ];
  const screen = [problem, clean(f?.agent_does) && `The agent does: ${clean(f?.agent_does)}`, clean(f?.person_keeps) && `A person keeps: ${clean(f?.person_keeps)}`]
    .filter((x): x is string => !!x);
  const ref = src.idea?.source_ref ?? null;
  return { hook: clean(src.idea?.title) || problem, script: parts.join('\n'), links: ref && /^https?:\/\//.test(ref) ? [ref] : [], screen };
}

/** One brief, or why there is none. */
export function buildBrief(pick: VideoPick, src: SlotSource, ctx: BriefContext): { brief: BriefDraft } | { brief: null; why: string } {
  const s = pick.series;
  const next = nextStep(pick, ctx);
  let body: ReturnType<typeof fromSlot>;
  if (s.existing_plan) {
    if (!ctx.short_c) return { brief: null, why: `${s.name} reuses Short C of the Weekly Live Shorts, and no Short C is planned for this week yet` };
    body = fromShortC(ctx.short_c, next);
  } else {
    body = fromSlot(src, next);
    if (!body) return { brief: null, why: 'the slot has no idea or framing to brief yet' };
  }
  const avatar = s.host === 'avatar';
  const disclosure = avatar ? clean(ctx.disclosure_line) || DEFAULT_DISCLOSURE : null;
  const screen = [...body.screen.slice(0, 4), ...(disclosure ? [disclosure] : [])];
  return {
    brief: {
      slot_id: src.slot_id,
      local_date: pick.local_date,
      slot_key: pick.slot_key,
      series_key: s.key,
      series_name: s.name,
      host: s.host,
      format: s.format,
      script_kind: avatar ? 'script' : 'outline',
      script: body.script,
      script_hash: scriptHash(body.script),
      hook: body.hook,
      on_screen_text: screen,
      length_s_min: s.seconds[0],
      length_s_max: s.seconds[1],
      aspect_ratio: s.format === 'long_form' ? '16:9' : '9:16',
      next_step: next,
      source_links: [...new Set(body.links)],
      due_date: addDays(pick.local_date, -DUE_DAYS_BEFORE),
      disclosure_line: disclosure,
      blocked_topics: avatar ? blockedTopicsIn(`${body.hook}\n${body.script}`, ctx.blocked_topics) : [],
      status: avatar ? 'waiting_on_ali' : 'ready',
    },
  };
}
