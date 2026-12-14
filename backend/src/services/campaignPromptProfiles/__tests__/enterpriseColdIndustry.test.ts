/**
 * Enterprise cold, round 2 (2026-12-07, session CC-20261125-k4vd): the three dry-run fixes
 * (repeated subjects, fact drift) plus industry-only examples and live case studies.
 */
import { buildSystemPrompt, buildUserPromptForTests } from '../../aiMessageService';
import {
  factProblems, figuresIn, normalizeSubject, parseFactBank, profileLinksFor, screenEnterpriseColdDraft,
} from '../enterpriseColdProfile';
import { caseStudyBlock, chooseCaseStudies, resolveIndustry, stepWantsCaseStudy, CaseStudyCard } from '../enterpriseColdIndustry';
import { draftEnterpriseCold } from '../enterpriseColdDraft';

const DEMO = 'https://enterprise.colaberry.ai/demo-pilot';
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const body = (extra = '') => `<p>Hi Jordan,</p><p>${words(60)} ${extra}</p><p>Worth a look?</p>`;

const PLAYBOOK = [
  { key: 'it_services', label: 'IT services', match: ['information technology', 'computer software'], examples: ['ticket triage and routing', 'statement-of-work drafting'] },
  { key: 'higher_ed', label: 'higher education', match: ['higher education', 'e-learning'], examples: ['admissions inquiries', 'transfer credit evaluation'], case_study_industries: ['education'] },
  { key: 'other', label: 'their industry', match: [], examples: ['work re-keyed between systems'] },
];
const STORIES: CaseStudyCard[] = [
  { slug: 'a', title: 'Every Lead Has a History', summary: 'An admissions team...', industry: 'Education', url: 'https://enterprise.colaberry.ai/stories/a' },
  { slug: 'b', title: 'The Request Was Messy', summary: 'A ground transportation company...', industry: 'Transportation', url: 'https://enterprise.colaberry.ai/stories/b' },
  { slug: 'c', title: 'Recovering the Calls', summary: 'An admissions team lost calls...', industry: 'Education', url: 'https://enterprise.colaberry.ai/stories/c' },
];
const FACTS = `FACT BANK:
F1: MIT found that 95% of company generative AI pilots produced no measurable return. [Source to name: MIT NANDA, The GenAI Divide]
F5: In March 2026 Anthropic committed an initial $100 million to its Claude Partner Network. [Source to name: anthropic.com, 12 Mar 2026]
F7: Job postings for Forward Deployed Engineers rose about 800% in the first nine months of 2025. [Source to name: Indeed data via the Financial Times]`;

describe('industry resolution', () => {
  it('matches our lead industry values by substring, case-insensitive', () => {
    expect(resolveIndustry('Information Technology & Services', PLAYBOOK)).toMatchObject({ key: 'it_services', matched: true });
    expect(resolveIndustry('higher education', PLAYBOOK).caseStudyIndustries).toEqual(['education']);
  });
  it('unknown, empty or unmatched industry gets the other entry, never another industry', () => {
    expect(resolveIndustry('farming', PLAYBOOK)).toMatchObject({ key: 'other', matched: false });
    expect(resolveIndustry('', PLAYBOOK).examples).toEqual(['work re-keyed between systems']);
    expect(resolveIndustry('anything', null).key).toBe('other');
    expect(resolveIndustry('anything', [{ bad: true }]).examples.length).toBeGreaterThan(0);
  });
});

describe('case studies', () => {
  const edu = resolveIndustry('higher education', PLAYBOOK);
  const it_ = resolveIndustry('information technology', PLAYBOOK);
  it('same-industry stories first, up to two, deterministic per person', () => {
    const picks = chooseCaseStudies(STORIES, edu, '42');
    expect(picks.length).toBe(2);
    expect(picks.every((p) => p.sameIndustry && p.industry === 'Education')).toBe(true);
    expect(chooseCaseStudies(STORIES, edu, '42')).toEqual(picks);
  });
  it('no same-industry story: one cross-industry story, labelled as a different industry', () => {
    const picks = chooseCaseStudies(STORIES, it_, '7');
    expect(picks).toHaveLength(1);
    expect(picks[0].sameIndustry).toBe(false);
    expect(caseStudyBlock(picks, it_).join('\n')).toMatch(/DIFFERENT industry .*never imply it was their industry/);
  });
  it('nothing published (or the read failed): says so and offers no link', () => {
    expect(chooseCaseStudies([], edu, '1')).toEqual([]);
    expect(caseStudyBlock([], edu)[0]).toMatch(/none published.*no link/);
  });
  it('a story without a summary is never offered', () => {
    expect(chooseCaseStudies([{ ...STORIES[0], summary: '' }], edu, '1')).toEqual([]);
  });
});

function ctx(industry: string, cold = true): any {
  const ind = resolveIndustry(industry, PLAYBOOK);
  return {
    lead: { name: 'Marcus Hale', firstName: 'Marcus', email: 'm@x.example', company: 'Ridgeview College', title: 'Provost', industry, notes: '', employeeCount: 900 },
    campaign: {
      name: 'Red Carpet', type: 'executive_outreach', senderName: 'Ali', step: 3, totalSteps: 7, stepGoal: 'g', promptProfile: 'enterprise_cold', allowedLinks: [DEMO],
      ...(cold ? { enterpriseCold: { seriesSubjects: ['one process', 'what you get'], industry: ind, caseStudies: chooseCaseStudies(STORIES, ind, '9') } } : {}),
    },
    engagement: {}, previousMessages: [], allowedUrls: {}, cohort: null,
  };
}
const p = (industry: string, cold = true): any => ({
  channel: 'email', ai_instructions: 'EMAIL 4.', tone: 'consultative', lead: { name: 'Marcus Hale' },
  campaignContext: { type: 'executive_outreach', name: 'Red Carpet', system_prompt: `You are Ali.\n${FACTS}` }, compositeContext: ctx(industry, cold),
});

describe('user prompt', () => {
  it('prints only this person\'s industry examples, the case studies and the used subjects', () => {
    const user = buildUserPromptForTests(p('higher education'));
    expect(user).toContain('admissions inquiries');
    expect(user).not.toContain('ticket triage');
    expect(user).toContain('Every Lead Has a History');
    expect(user).toContain('same industry as this person (higher education)');
    expect(user).toContain('SUBJECTS ALREADY USED IN THIS SERIES (never reuse one): "one process", "what you get"');
  });
  it('the offered story links are allowed in this email; other story links are not', () => {
    const links = profileLinksFor(ctx('higher education'));
    expect(links).toContain(DEMO);
    expect(links.some((l) => l.includes('/stories/'))).toBe(true);
    expect(links).not.toContain('https://enterprise.colaberry.ai/stories/b');
    expect(buildSystemPrompt('email', p('higher education'))).toContain('/stories/');
  });
  it('without the loaded inputs the prompt still builds (no examples block)', () => {
    expect(buildUserPromptForTests(p('higher education', false))).not.toContain('INDUSTRY EXAMPLES');
  });
});

describe('repeated subjects (fix 1)', () => {
  it('normalizes case, punctuation and Re:', () => {
    expect(normalizeSubject('Re: Next Steps!')).toBe('next steps');
  });
  it('rejects a subject already used; accepts a new one', () => {
    const base = { body: body(), links: [DEMO] };
    expect(screenEnterpriseColdDraft({ ...base, subject: 'What you get', previousSubjects: ['what you get'] }).join()).toMatch(/already used/);
    expect(screenEnterpriseColdDraft({ ...base, subject: 'the meeting', previousSubjects: ['what you get'] })).toEqual([]);
  });
});

describe('fact drift (fix 3)', () => {
  const facts = parseFactBank(FACTS);
  it('parses fact lines without their source', () => {
    expect(facts).toHaveLength(3);
    expect(facts[2]).not.toContain('Financial Times');
  });
  it('normalizes figures: $100M equals $100 million, 95 percent equals 95%', () => {
    expect(figuresIn('$100M and 95 percent')).toEqual(figuresIn('$100 million and 95%'));
  });
  it('the dry-run drift is caught: 800% "in the past year" loses 2025', () => {
    expect(factProblems('<p>postings rose about 800% in the past year</p>', facts).join()).toMatch(/lost its date/);
    expect(factProblems('<p>postings rose about 800% in the first nine months of 2025</p>', facts)).toEqual([]);
  });
  it('an undated fact needs no year; an invented figure is rejected', () => {
    expect(factProblems('<p>MIT found 95% of pilots produced no return</p>', facts)).toEqual([]);
    expect(factProblems('<p>Teams save 40% of their time</p>', facts).join()).toMatch(/not in the FACT BANK/);
  });
  it('no fact bank in the prompt: nothing to check', () => {
    expect(factProblems('<p>40%</p>', [])).toEqual([]);
  });
});

describe('greeting, story link, featured pool', () => {
  it('a body that does not open with Hi or Hello is rejected', () => {
    expect(screenEnterpriseColdDraft({ subject: 'x', body: `<p>${words(60)}</p>`, links: [DEMO] }).join()).toMatch(/does not open/);
    expect(screenEnterpriseColdDraft({ subject: 'x', body: `<p>Hello there,</p><p>${words(60)}</p>`, links: [DEMO] })).toEqual([]);
  });
  it('a case-study step must link one of the offered stories', () => {
    const url = STORIES[0].url;
    const base = { subject: 'x', links: [DEMO, url], requiredOneOf: [url] };
    expect(screenEnterpriseColdDraft({ ...base, body: body() }).join()).toMatch(/case study link/);
    expect(screenEnterpriseColdDraft({ ...base, body: body(`<a href="${url}">the story</a>`) })).toEqual([]);
  });
  it('only steps naming the CASE STUDIES block ask for a story', () => {
    expect(stepWantsCaseStudy('Tell one story from CASE STUDIES.')).toBe(true);
    expect(stepWantsCaseStudy('Do not use a case study in this email.')).toBe(false);
  });
  it('cross-industry picks come only from the top featured stories', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...STORIES[1], slug: `s${i}`, url: `https://enterprise.colaberry.ai/stories/s${i}` }));
    const ind = resolveIndustry('information technology', PLAYBOOK);
    for (let seed = 0; seed < 30; seed++) {
      expect(['s0', 's1', 's2']).toContain(chooseCaseStudies(many, ind, String(seed))[0].slug);
    }
  });
  it('the draft requires the link on a case-study step and not on others', async () => {
    const story = ctx('higher education').campaign.enterpriseCold.caseStudies[0].url;
    const gen = jest.fn().mockResolvedValue({ subject: 'a ridgeview example', body: body(`<a href="${story}">story</a>`), tokens_used: 1 });
    const params = { ...p('higher education'), ai_instructions: 'Tell one story from CASE STUDIES.' };
    const out = await draftEnterpriseCold(params, { subject: 'a real example', body: body(), tokens_used: 1 } as any, gen);
    expect(gen.mock.calls[0][0].ai_instructions).toMatch(/case study link/);
    expect(out.ok).toBe(true);
    const plain = await draftEnterpriseCold(p('higher education'), { subject: 'fresh at ridgeview', body: body(), tokens_used: 1 } as any, gen);
    expect(plain).toMatchObject({ ok: true, rewrites: 0 });
  });
});

describe('draft uses the new rules for the rewrite', () => {
  it('a repeated subject is rewritten once; a second repeat is held', async () => {
    const first = { subject: 'one process', body: body(), tokens_used: 10 } as any;
    const gen = jest.fn().mockResolvedValue({ subject: 'one process', body: body(), tokens_used: 5 });
    const out = await draftEnterpriseCold(p('higher education'), first, gen);
    expect(gen).toHaveBeenCalledTimes(1);
    expect(gen.mock.calls[0][0].ai_instructions).toMatch(/already used/);
    expect(out.ok).toBe(false);
  });
  it('a drifted figure is rewritten and passes when the rewrite keeps the date', async () => {
    const first = { subject: 'on the ground', body: body('demand rose 800% last year'), tokens_used: 10 } as any;
    const gen = jest.fn().mockResolvedValue({ subject: 'ridgeview on the ground', body: body('demand rose 800% in the first nine months of 2025'), tokens_used: 5 });
    const out = await draftEnterpriseCold(p('higher education'), first, gen);
    expect(out).toMatchObject({ ok: true, rewrites: 1 });
  });
});
