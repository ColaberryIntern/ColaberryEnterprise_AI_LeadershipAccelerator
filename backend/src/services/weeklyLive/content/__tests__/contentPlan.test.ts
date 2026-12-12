import { buildContentPlan, reviewPlan, reviewShorts, type ContentPlanInput, type TrendCandidate } from '../contentPlan';
import { CASE_STEPS, STORY_KINDS, type CaseChart, type PlannedShort } from '../../shorts/shortMix';
import { VIRAL_WEIGHTS } from '../../scoring';
import type { BuzzVerdict, FoundVideo } from '../../shorts/buzzRules';
import type { DatedStory } from '../../shorts/newsFreshness';
import type { ClipMark } from '../clipOffsets';

const part = { pass: true, days: 3, proof: [] as FoundVideo[], found: 0 };
const buzz = (pass: boolean): BuzzVerdict => ({
  pass,
  topic: part as unknown as BuzzVerdict['topic'],
  likeOurs: part as unknown as BuzzVerdict['likeOurs'],
  reason: pass ? 'ok' : 'nobody is posting about it',
  humanCheck: 'check the links',
});

// brokeOn is required copy now, not decoration: a story with no established date cannot be called
// this week's (newsFreshness, Ali 2026-12-10). The class in this fixture is 2026-12-14.
const story = (label: string, pass = true, brokeOn = '2026-12-12'): DatedStory => ({ label, pass, fresh: pass, proof: null, brokeOn });

const clip = (id: string): ClipMark => ({
  momentId: id, kind: 'clip', startSeconds: 580, tapSeconds: 600,
  timecode: '9:40', tapTimecode: '10:00', slideIndex: null, slideTitle: null, note: null,
});

const base: ContentPlanInput = {
  sessionId: '11111111-1111-1111-1111-111111111111',
  airDate: '2026-12-14',
  classTopic: 'Get your Mondays back',
  now: new Date('2026-12-14T23:00:00.000Z'),
};

const allStories = () => Object.fromEntries(STORY_KINDS.map((k) => [k, story(`${k} story`)]));

describe('buildContentPlan', () => {
  it('always lays out four Shorts, A to D, each in its contracted role', () => {
    const plan = buildContentPlan(base);
    expect(plan.shorts.map((s) => s.slot)).toEqual(['A', 'B', 'C', 'D']);
    expect(plan.shorts.map((s) => s.role)).toEqual(['viral_parody', 'new_test_parody', 'ai_news', 'class_topic']);
  });

  it('gives the class topic to D and to nobody else', () => {
    const plan = buildContentPlan(base);
    const d = plan.shorts.find((s) => s.slot === 'D');
    expect(d?.usesClassTopic).toBe(true);
    expect(d?.title).toBe('Get your Mondays back');
    expect(plan.shorts.filter((s) => s.usesClassTopic)).toHaveLength(1);
  });

  it('takes the first passing trend for A and the second for B', () => {
    const trends: TrendCandidate[] = [{ label: 'first trend', buzz: buzz(true) }, { label: 'second trend', buzz: buzz(true) }];
    const plan = buildContentPlan({ ...base, trends });
    expect(plan.shorts[0].title).toBe('first trend');
    expect(plan.shorts[1].title).toBe('second trend');
    expect(plan.shorts[0].buzz?.pass).toBe(true);
  });

  it('skips a trend whose buzz check failed rather than planning a Short on it', () => {
    const trends: TrendCandidate[] = [{ label: 'dead trend', buzz: buzz(false) }, { label: 'live trend', buzz: buzz(true) }];
    const plan = buildContentPlan({ ...base, trends });
    expect(plan.shorts[0].title).toBe('live trend');
    expect(plan.shorts[1].buzz).toBeUndefined();
    expect(plan.problems).toContain('B: no buzz check');
  });

  it('assembles C from the four story kinds and reports any that is missing', () => {
    const plan = buildContentPlan({ ...base, stories: { revolutionary: story('r'), informational: story('i') } });
    const c = plan.shorts.find((s) => s.slot === 'C');
    expect(c?.stories?.map((s) => s.kind)).toEqual(['revolutionary', 'informational']);
    expect(plan.problems).toContain('C: no exciting story');
    expect(plan.problems).toContain('C: no entertaining story');
  });

  it('reports a story that has no 100,000 view video rather than letting it through', () => {
    const plan = buildContentPlan({ ...base, stories: { ...allStories(), exciting: story('thin one', false) } });
    expect(plan.problems).toContain('C: the exciting story ("thin one") has no video with 100,000+ views');
  });

  it('names the copy a human still owes, per slot', () => {
    const plan = buildContentPlan(base);
    expect(plan.toWrite).toContain('A needs a title, a closing line that lands on building with AI, a "make the case" chart');
    expect(plan.toWrite).toContain('C needs a title, a closing line that lands on building with AI');
    expect(plan.toWrite.some((t) => t.startsWith('D needs'))).toBe(false);
  });

  it('says so when no moments were tapped, because then there are no timecodes', () => {
    expect(buildContentPlan(base).toWrite).toContain('no moments were tapped in class, so there are no clip timecodes');
    expect(buildContentPlan({ ...base, clips: [clip('m1')] }).toWrite)
      .not.toContain('no moments were tapped in class, so there are no clip timecodes');
  });

  it('is never ready straight out of the builder, because the copy is not written yet', () => {
    expect(buildContentPlan({ ...base, clips: [clip('m1')], stories: allStories() }).ready).toBe(false);
  });

  it('stamps when it was built and does not reach for the clock when told the time', () => {
    expect(buildContentPlan(base).builtAt).toBe('2026-12-14T23:00:00.000Z');
  });

  it('gives the same plan for the same input', () => {
    const a = buildContentPlan({ ...base, stories: allStories() });
    const b = buildContentPlan({ ...base, stories: allStories() });
    expect(a).toEqual(b);
  });
});

describe('reviewShorts and reviewPlan', () => {
  const chart = (): CaseChart => ({
    steps: CASE_STEPS.map((label) => ({ label, title: `${label} title`, text: `${label} text` })),
    trace: [
      { time: '0:00', beat: 'the hook', borrows: 'the trailer', proofUrl: 'https://example.com/a', why: 'it is the moment' },
      { time: '0:05', beat: 'the turn', borrows: 'the reaction', proofUrl: 'https://example.com/b', why: 'it lands the joke' },
      { time: '0:12', beat: 'the payoff', borrows: 'the speech', proofUrl: 'https://example.com/c', why: 'it sets up the card' },
    ],
    viral: Object.fromEntries(Object.entries(VIRAL_WEIGHTS).map(([k, max]) => [k, max])),
  });

  const ENDING = 'Come build with AI on Monday.';

  const complete = (): PlannedShort[] => [
    { slot: 'A', role: 'viral_parody', title: 'A title', ending: ENDING, usesClassTopic: false, buzz: buzz(true), caseChart: chart() },
    { slot: 'B', role: 'new_test_parody', title: 'B title', ending: ENDING, usesClassTopic: false, buzz: buzz(true), caseChart: chart() },
    { slot: 'C', role: 'ai_news', title: 'C title', ending: ENDING, usesClassTopic: false, stories: STORY_KINDS.map((kind) => ({ ...story(`${kind} story`), kind })) },
    { slot: 'D', role: 'class_topic', title: 'D title', ending: '', usesClassTopic: true },
  ];

  it('passes a plan whose copy is written and whose clips exist', () => {
    const review = reviewShorts(complete(), [clip('m1')]);
    expect(review.problems).toEqual([]);
    expect(review.toWrite).toEqual([]);
    expect(review.ready).toBe(true);
  });

  it('holds a plan back when a closing line does not land on building with AI', () => {
    const shorts = complete();
    shorts[0].ending = 'See you Monday.';
    const review = reviewShorts(shorts, [clip('m1')]);
    expect(review.problems).toContain('A: must end on learning or building with AI');
    expect(review.ready).toBe(false);
  });

  it('holds a plan back when a Short other than D reaches for the class topic', () => {
    const shorts = complete();
    shorts[1].usesClassTopic = true;
    expect(reviewShorts(shorts, [clip('m1')]).problems).toContain('B: leave the class topic to D');
  });

  it('re-judges a plan after its copy is edited, which is the only way ready becomes true', () => {
    const built = buildContentPlan({ ...base, clips: [clip('m1')], stories: allStories() });
    expect(built.ready).toBe(false);
    const edited = reviewPlan({ ...built, shorts: complete() });
    expect(edited.ready).toBe(true);
    expect(edited.builtAt).toBe(built.builtAt);
    expect(edited.sessionId).toBe(built.sessionId);
  });
});

describe('the news rule has two halves, and both run in the plan', () => {
  it('reports a story that broke before the window as a plan problem', () => {
    const stories = { ...allStories(), exciting: story('exciting story', true, '2026-11-20') };
    const plan = buildContentPlan({ ...base, stories });
    expect(plan.problems.join(' ')).toContain('"exciting story" is not from this week');
    expect(plan.ready).toBe(false);
  });

  it('reports a story that repeats the previous roundup', () => {
    const stories = { ...allStories(), revolutionary: story('the Nvidia chip story') };
    const plan = buildContentPlan({ ...base, stories, priors: [{ airDate: '2026-12-07', beats: ['Nvidia'] }] });
    expect(plan.problems.join(' ')).toContain('continues "Nvidia" from the previous roundup');
    expect(plan.ready).toBe(false);
  });

  it('says nothing about freshness when every story is this week\'s and repeats nothing', () => {
    const plan = buildContentPlan({ ...base, stories: allStories(), priors: [{ airDate: '2026-12-07', beats: ['Qwen'] }] });
    expect(plan.problems.join(' ')).not.toContain('not from this week');
  });

  it('echoes the priors onto the plan, so a re-review cannot silently drop the check', () => {
    const stories = { ...allStories(), revolutionary: story('the Nvidia chip story') };
    const priors = [{ airDate: '2026-12-07', beats: ['Nvidia'] }];
    const built = buildContentPlan({ ...base, stories, priors });
    expect(built.priors).toEqual(priors);
    // The hazard this guards: a human edits the copy, the plan is re-judged, and the repeat vanishes.
    const edited = reviewPlan(built);
    expect(edited.problems.join(' ')).toContain('continues "Nvidia"');
  });

  it('defaults priors to an empty list rather than undefined', () => {
    expect(buildContentPlan(base).priors).toEqual([]);
  });
});
