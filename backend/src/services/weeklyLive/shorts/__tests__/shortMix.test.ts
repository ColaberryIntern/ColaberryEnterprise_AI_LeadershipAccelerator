import { VIRAL_WEIGHTS } from '../../scoring';
import type { BuzzVerdict, StoryProof } from '../buzzRules';
import { checkCaseChart, checkShortMix, endsOnBuildingWithAi, STORY_KINDS, type CaseChart, type PlannedShort } from '../shortMix';

/** The four-Short contract, using the Ep 2 plan v3.1 that Ali approved on Dec 2 as the passing example. */
const part = { pass: true, days: 3, checked: 5, meeting: 4, proof: [] };
const passing: BuzzVerdict = { pass: true, topic: part, likeOurs: { ...part, days: 14 }, reason: 'Both parts pass.', humanCheck: 'h' };
const chart = (): CaseChart => ({
  steps: ['The moment', 'What is working', 'What we borrow', 'Our twist', 'The payoff'].map((label, i) => ({ label: `${i + 1} · ${label}`, title: 't', text: 'x' })),
  trace: [1, 2, 3].map((i) => ({ time: `${i}s`, beat: 'b', borrows: 'the final trailer', proofUrl: `https://www.youtube.com/watch?v=${i}`, why: 'Hook' }))
    .concat([{ time: 'end', beat: 'End card', borrows: 'Our call to action', proofUrl: null as unknown as string, why: 'CTA' }]),
  viral: { ...VIRAL_WEIGHTS, hook: 18 },
});
const story = (kind: typeof STORY_KINDS[number], pass = true): StoryProof & { kind: typeof kind } => ({ kind, label: kind, pass, fresh: pass, proof: null });
const week = (): PlannedShort[] => [
  { slot: 'A', role: 'viral_parody', title: 'Too Realistic', ending: 'I built an AI for the boring missions.', usesClassTopic: false, buzz: passing, caseChart: chart() },
  { slot: 'B', role: 'new_test_parody', title: 'Inboxday', ending: 'I built an AI for this.', usesClassTopic: false, buzz: passing, caseChart: chart() },
  { slot: 'C', role: 'ai_news', title: 'This week in AI', ending: 'Every Monday night we build with AI, live.', usesClassTopic: false, stories: STORY_KINDS.map((k) => story(k)) },
  { slot: 'D', role: 'class_topic', title: 'Sent at 3 AM', ending: 'Check it before it sends.', usesClassTopic: true },
];

it('the approved Ep 2 mix passes', () => { expect(checkShortMix(week())).toEqual([]); });

it('needs exactly four Shorts, A to D', () => {
  expect(checkShortMix(week().slice(0, 3))[0]).toMatch(/exactly four/);
});

it('A and B fail without a passing buzz check (Wrapped on Dec 2)', () => {
  const w = week(); w[1].buzz = { ...passing, pass: false, reason: 'Too early' };
  expect(checkShortMix(w)).toEqual(['B: buzz check did not pass (Too early)']);
  delete w[0].buzz;
  expect(checkShortMix(w)).toContain('A: no buzz check');
});

it('A, B and C end on building with AI and leave the class topic to D', () => {
  const w = week(); w[0].ending = 'My AI sorted it overnight.'; w[0].usesClassTopic = true; w[3].usesClassTopic = false;
  expect(checkShortMix(w)).toEqual(expect.arrayContaining(['A: must end on learning or building with AI', 'A: leave the class topic to D', 'D: must be about the class topic']));
});

it('C needs all four kinds of story, each with a 100k video', () => {
  const w = week(); w[2].stories = [story('revolutionary'), story('informational', false), story('exciting')];
  expect(checkShortMix(w)).toEqual(['C: the informational story ("informational") has no video with 100,000+ views', 'C: no entertaining story']);
});

it('a parody needs its "Make the case" chart with at least three beats traced to proof links', () => {
  const c = chart(); c.trace = c.trace.slice(2);
  expect(checkCaseChart(c, 'B')).toEqual(['B: only 1 beats are traced to a proof link; at least 3 needed']);
  expect(checkCaseChart(undefined, 'A')).toEqual(['A: no "Make the case" chart']);
  const s = chart(); s.steps[3].label = 'Why'; s.viral.hook = 21;
  expect(checkCaseChart(s, 'A')).toEqual(['A: chart step 4 should be "Our twist"', 'A: viral line hook must be 0 to 20']);
});

it.each([['I built an AI for this.', true], ['Start learning AI today', true], ['Come build with AI with us', true], ['My AI sorted it overnight.', false], ['Weekly Live, Mondays', false]])(
  'endsOnBuildingWithAi(%s) is %s', (line, ok) => { expect(endsOnBuildingWithAi(line as string)).toBe(ok); });
