import { CONTENT_RULES } from '../../handoff/contentTodo';
import { CASE_STEPS, SHORT_ROLES, type PlannedShort, type Slot } from '../../shorts/shortMix';
import type { BuzzVerdict, FoundVideo, StoryProof } from '../../shorts/buzzRules';
import type { ClipMark } from '../clipOffsets';
import type { ContentPlan } from '../contentPlan';
import { renderContentPlan, type ContentFacts } from '../contentRender';

const video = (over: Partial<FoundVideo> = {}): FoundVideo => ({
  id: 'v1',
  url: 'https://www.youtube.com/watch?v=v1',
  title: 'A proof video',
  channel: 'Some Channel',
  description: 'a skit about it',
  views: 250_000,
  publishedAt: '2026-12-09T10:00:00Z',
  ageDays: 2,
  ...over,
});

const part = (pass: boolean) => ({ pass, days: 3, checked: 7, meeting: pass ? 4 : 1, proof: pass ? [video()] : [] });
const buzz = (pass = true): BuzzVerdict => ({
  pass,
  topic: part(pass),
  likeOurs: part(pass),
  reason: pass ? 'Both parts pass.' : 'Too early or too late.',
  humanCheck: 'Open the proof links before scripting.',
});

const story = (kind: string, over: Partial<StoryProof> = {}) => ({
  kind: kind as never,
  label: `${kind} story`,
  pass: true,
  fresh: true,
  proof: video({ id: kind }),
  ...over,
});

const clip = (over: Partial<ClipMark> = {}): ClipMark => ({
  momentId: 'm1',
  kind: 'quote',
  startSeconds: 95,
  tapSeconds: 110,
  timecode: '1:35',
  tapTimecode: '1:50',
  slideIndex: 4,
  slideTitle: 'Where the work goes',
  ...over,
} as ClipMark);

function short(slot: Slot, over: Partial<PlannedShort> = {}): PlannedShort {
  const base: PlannedShort = {
    slot,
    role: SHORT_ROLES[slot],
    title: `${slot} title`,
    ending: 'come build with AI',
    usesClassTopic: slot === 'D',
  };
  if (slot === 'A' || slot === 'B') base.buzz = buzz();
  if (slot === 'C') base.stories = ['revolutionary', 'informational', 'exciting', 'entertaining'].map((k) => story(k)) as never;
  return { ...base, ...over };
}

function plan(over: Partial<ContentPlan> = {}): ContentPlan {
  return {
    sessionId: 'abc-123',
    airDate: '2026-12-14',
    classTopic: 'Get Your Mondays Back',
    shorts: (['A', 'B', 'C', 'D'] as Slot[]).map((s) => short(s)),
    clips: [clip()],
    // Required since the news rule landed: a plan carries the beats last week's roundup covered.
    priors: [],
    problems: [],
    toWrite: [],
    ready: true,
    builtAt: '2026-12-15T02:10:00.000Z',
    ...over,
  };
}

const facts: ContentFacts = {
  episodeLabel: 'Ep 4',
  classTitle: 'Get Your Mondays Back (Week 8)',
  airLabel: 'Mon Dec 14, 2026',
  dueLabel: 'Mon Dec 21, 2026',
  forWhom: 'Piyush and Sohail',
};

describe('renderContentPlan: the document', () => {
  it('is one self-contained page with its styles inline', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<style>');
    // Nothing is fetched: an attachment has to read the same offline as in a browser.
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/<script/i);
    expect(html.match(/<body>/g)).toHaveLength(1);
    expect(html.match(/<\/body>/g)).toHaveLength(1);
  });

  it('leads with the episode, the class, the air date and the due date', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html).toContain('Ep 4');
    expect(html).toContain('Get Your Mondays Back (Week 8)');
    expect(html).toContain('Mon Dec 14, 2026');
    expect(html).toContain('Mon Dec 21, 2026');
    expect(html).toContain('Piyush and Sohail');
  });

  it('carries no em or en dash, which is house style', () => {
    const html = renderContentPlan(plan({ problems: ['A: no chart'], toWrite: ['A: a title'] }), facts);
    expect(html).not.toMatch(/[–—]/);
  });

  it('every jump link points at a section that exists', () => {
    for (const p of [plan(), plan({ problems: ['A: no chart'] }), plan({ clips: [] })]) {
      const html = renderContentPlan(p, facts);
      const hrefs = [...html.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]);
      expect(hrefs.length).toBeGreaterThan(3);
      for (const id of hrefs) expect(html).toContain(`id="${id}"`);
    }
  });

  it('closes every section, div and table it opens', () => {
    const html = renderContentPlan(plan({ problems: ['p'], toWrite: ['t'] }), facts);
    for (const tag of ['section', 'div', 'table', 'ul', 'tbody']) {
      const open = (html.match(new RegExp(`<${tag}[ >]`, 'g')) || []).length;
      const close = (html.match(new RegExp(`</${tag}>`, 'g')) || []).length;
      expect([tag, open]).toEqual([tag, close]);
    }
  });
});

describe('renderContentPlan: what it says about the work', () => {
  it('opens with what is owed, because that is the ask', () => {
    const html = renderContentPlan(plan({ toWrite: ['A: a title', 'B: a closing line'], ready: false }), facts);
    expect(html.indexOf('id="owed"')).toBeLessThan(html.indexOf('id="shorts"'));
    expect(html).toContain('A: a title');
    expect(html).toContain('B: a closing line');
    expect(html).toContain('2 things still owed');
  });

  it('says so plainly when nothing is outstanding', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html).toContain('Nothing is outstanding');
    expect(html).toContain('ready to shoot');
  });

  it('counts one owed thing in the singular', () => {
    const html = renderContentPlan(plan({ toWrite: ['A: a title'], ready: false }), facts);
    expect(html).toContain('1 thing still owed');
  });

  it('shows the problems section only when there are problems', () => {
    expect(renderContentPlan(plan(), facts)).not.toContain('id="problems"');
    const html = renderContentPlan(plan({ problems: ['C: no exciting story'], ready: false }), facts);
    expect(html).toContain('id="problems"');
    expect(html).toContain('C: no exciting story');
  });

  it('marks a blank title and a missing closing line rather than inventing them', () => {
    const html = renderContentPlan(plan({ shorts: [short('A', { title: '', ending: '' }), short('B'), short('C'), short('D')] }), facts);
    expect(html).toContain('no title yet');
    expect(html).toContain('No closing line yet');
  });

  it('asks D for no closing line, because the contract does not', () => {
    const html = renderContentPlan(plan({ shorts: [short('A'), short('B'), short('C'), short('D', { ending: '' })] }), facts);
    expect(html.match(/No closing line yet/g)).toBeNull();
  });
});

describe('renderContentPlan: the proof', () => {
  it('shows both parts of the buzz rule, with the verdict and the proof links', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html).toContain('People are talking about it');
    expect(html).toContain('People watch jokes like ours about it');
    expect(html).toContain('https://www.youtube.com/watch?v=v1');
    expect(html).toContain('250,000 views');
    expect(html).toContain('Open the proof links before scripting.');
  });

  it('says there is no proven trend rather than leaving the slot looking fine', () => {
    const html = renderContentPlan(plan({ shorts: [short('A', { buzz: undefined }), short('B'), short('C'), short('D')] }), facts);
    expect(html).toContain('No buzz check has passed for this slot');
  });

  it('shows a failing buzz part as failing', () => {
    const html = renderContentPlan(plan({ shorts: [short('A', { buzz: buzz(false) }), short('B'), short('C'), short('D')] }), facts);
    expect(html).toContain('fails');
  });

  it('lists the four news stories with their proof videos', () => {
    const html = renderContentPlan(plan(), facts);
    for (const kind of ['revolutionary', 'informational', 'exciting', 'entertaining']) expect(html).toContain(`${kind} story`);
    expect(html).toContain('proven');
  });

  it('flags a news story that is not from this week', () => {
    const shorts = [short('A'), short('B'), short('C', { stories: [story('revolutionary', { fresh: false })] as never }), short('D')];
    const html = renderContentPlan(plan({ shorts }), facts);
    expect(html).toContain('not from this week');
  });

  it('says when a story has no video at the bar', () => {
    const shorts = [short('A'), short('B'), short('C', { stories: [story('exciting', { pass: false, proof: null })] as never }), short('D')];
    const html = renderContentPlan(plan({ shorts }), facts);
    expect(html).toContain('no video at the bar');
    expect(html).toContain('unproven');
  });

  it('says views are hidden rather than printing a wrong number', () => {
    const shorts = [short('A'), short('B'), short('C', { stories: [story('exciting', { proof: video({ views: null }) })] as never }), short('D')];
    const html = renderContentPlan(plan({ shorts }), facts);
    expect(html).toContain('views hidden');
  });

  it('renders the make-the-case chart in the contract order', () => {
    const caseChart = {
      steps: CASE_STEPS.map((label, i) => ({ label, title: `t${i}`, text: `x${i}` })),
      trace: [{ time: '0:02', beat: 'the hook', borrows: 'the moment', proofUrl: 'https://example.com/a', why: 'it lands' }],
      viral: {},
    };
    const html = renderContentPlan(plan({ shorts: [short('A', { caseChart }), short('B'), short('C'), short('D')] }), facts);
    expect(html).toContain('Make the case');
    const positions = CASE_STEPS.map((s) => html.indexOf(s));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html).toContain('https://example.com/a');
  });
});

describe('renderContentPlan: clips, rules and provenance', () => {
  it('shows where to start the clip, not where the tap landed', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html).toContain('Start the clip');
    expect(html).toContain('1:35');
    expect(html).toContain('Where the work goes');
  });

  it('says no moments were tapped rather than showing an empty table', () => {
    const html = renderContentPlan(plan({ clips: [] }), facts);
    expect(html).toContain('No moments were tapped');
    expect(html).not.toContain('Start the clip');
  });

  it('reads the standing rules from the to-do rather than retyping them', () => {
    const html = renderContentPlan(plan(), facts);
    for (const rule of CONTENT_RULES) expect(html).toContain(rule.replace(/"/g, '&quot;'));
    // The price rule that reached Piyush wrong on 2026-12-09 must be the corrected one.
    expect(html).toContain('$0 to start');
  });

  it('records the session, the date and when it was built', () => {
    const html = renderContentPlan(plan(), facts);
    expect(html).toContain('abc-123');
    expect(html).toContain('2026-12-14');
    expect(html).toContain('2026-12-15T02:10:00.000Z');
  });
});

describe('renderContentPlan: untrusted text', () => {
  it('escapes a title that contains markup', () => {
    const shorts = [short('A', { title: '<img src=x onerror=alert(1)>' }), short('B'), short('C'), short('D')];
    const html = renderContentPlan(plan({ shorts }), facts);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });

  it('escapes the class title and the topic', () => {
    const html = renderContentPlan(plan({ classTopic: 'a & b' }), { ...facts, classTitle: '<b>bold</b>' });
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toContain('a &amp; b');
  });

  it('refuses a proof link that is not https, and still shows its text', () => {
    const bad = video({ url: 'javascript:alert(1)' as string, title: 'sneaky' });
    const shorts = [short('A'), short('B'), short('C', { stories: [story('exciting', { proof: bad })] as never }), short('D')];
    const html = renderContentPlan(plan({ shorts }), facts);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('sneaky');
  });
});
