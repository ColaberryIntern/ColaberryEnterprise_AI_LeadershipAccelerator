import { VIRAL_WEIGHTS } from '../scoring';
import type { BuzzVerdict, StoryProof } from './buzzRules';

/**
 * The weekly four-Short mix (Ali, 2026-12-01 and 12-02), as a contract the content plan generator (WL6.1)
 * must meet before a plan reaches Piyush and Sohail. Pure: it lists every problem instead of stopping.
 *
 *   A  viral_parody     the big swing: an outlandish parody of a pop-culture moment, passing the buzz check
 *   B  new_test_parody  a parody in a style we have not tried, passing the buzz check
 *   C  ai_news          "This week in AI" by Ali's avatar: a revolutionary, an informational, an exciting
 *                       and an entertaining story, each with a 100k+ view video, then a sarcastic turn
 *   D  class_topic      the one Short about the week's class topic
 *
 * A, B and C end on learning or building with AI in general (how our best Short ended), never the class
 * topic; only D carries the class topic. A and B each carry a "Make the case" chart, so a reader can see
 * what the parody borrows and from which proof video ("how does this have anything to do with Avengers?").
 */
export type Slot = 'A' | 'B' | 'C' | 'D';
export type ShortRole = 'viral_parody' | 'new_test_parody' | 'ai_news' | 'class_topic';
export const SHORT_ROLES: Readonly<Record<Slot, ShortRole>> = { A: 'viral_parody', B: 'new_test_parody', C: 'ai_news', D: 'class_topic' };
export const STORY_KINDS = ['revolutionary', 'informational', 'exciting', 'entertaining'] as const;
export type StoryKind = typeof STORY_KINDS[number];
export const CASE_STEPS = ['The moment', 'What is working', 'What we borrow', 'Our twist', 'The payoff'] as const;
const MIN_TRACED_BEATS = 3;

export interface CaseChart {
  steps: { label: string; title: string; text: string }[];
  /** One row per beat. borrows names the moment or proof video; proofUrl links it (null only for our own end card). */
  trace: { time: string; beat: string; borrows: string; proofUrl: string | null; why: string }[];
  viral: Record<string, number>;
}
export interface PlannedShort {
  slot: Slot; role: ShortRole; title: string;
  /** The closing line before the end card. */
  ending: string;
  usesClassTopic: boolean;
  buzz?: BuzzVerdict;
  stories?: (StoryProof & { kind: StoryKind })[];
  caseChart?: CaseChart;
}

/** "I built an AI for this", "come build with AI", "start learning AI": the ending A, B and C must reach. */
const BUILD_WITH_AI = /\b(build|built|building|builds|learn|learned|learning|learns)\b[^.!?]{0,40}\bAI\b|\bAI\b[^.!?]{0,30}\b(build|built|building)\b/i;
export const endsOnBuildingWithAi = (ending: string): boolean => BUILD_WITH_AI.test(ending);

export function checkCaseChart(c: CaseChart | undefined, slot: Slot): string[] {
  if (!c) return [`${slot}: no "Make the case" chart`];
  const out: string[] = [];
  const labels = c.steps.map((s) => s.label.replace(/^\d+\s*·\s*/, '').trim().toLowerCase());
  CASE_STEPS.forEach((s, i) => { if (labels[i] !== s.toLowerCase()) out.push(`${slot}: chart step ${i + 1} should be "${s}"`); });
  c.steps.forEach((s, i) => { if (!s.title.trim() || !s.text.trim()) out.push(`${slot}: chart step ${i + 1} is empty`); });
  const traced = c.trace.filter((r) => r.proofUrl && /^https:\/\//.test(r.proofUrl) && r.borrows.trim());
  if (traced.length < MIN_TRACED_BEATS) out.push(`${slot}: only ${traced.length} beats are traced to a proof link; at least ${MIN_TRACED_BEATS} needed`);
  c.trace.forEach((r, i) => { if (!r.beat.trim() || !r.why.trim()) out.push(`${slot}: trace row ${i + 1} is missing its beat or why`); });
  for (const [k, max] of Object.entries(VIRAL_WEIGHTS)) {
    const v = c.viral[k];
    if (typeof v !== 'number' || v < 0 || v > max) out.push(`${slot}: viral line ${k} must be 0 to ${max}`);
  }
  return out;
}

export function checkShortMix(shorts: readonly PlannedShort[]): string[] {
  const out: string[] = [];
  const slots = shorts.map((s) => s.slot).sort().join('');
  if (shorts.length !== 4 || slots !== 'ABCD') out.push(`the week needs exactly four Shorts, A to D; got ${slots || 'none'}`);
  for (const s of shorts) {
    if (s.role !== SHORT_ROLES[s.slot]) out.push(`${s.slot}: role should be ${SHORT_ROLES[s.slot]}, not ${s.role}`);
    if (s.slot === 'D') { if (!s.usesClassTopic) out.push('D: must be about the class topic'); continue; }
    if (s.usesClassTopic) out.push(`${s.slot}: leave the class topic to D`);
    if (!endsOnBuildingWithAi(s.ending)) out.push(`${s.slot}: must end on learning or building with AI`);
    if (s.slot === 'C') {
      const st = s.stories || [];
      for (const k of STORY_KINDS) {
        const story = st.find((x) => x.kind === k);
        if (!story) out.push(`C: no ${k} story`);
        else if (!story.pass) out.push(`C: the ${k} story ("${story.label}") has no video with 100,000+ views`);
      }
      continue;
    }
    if (!s.buzz) out.push(`${s.slot}: no buzz check`);
    else if (!s.buzz.pass) out.push(`${s.slot}: buzz check did not pass (${s.buzz.reason})`);
    out.push(...checkCaseChart(s.caseChart, s.slot));
  }
  return out;
}
