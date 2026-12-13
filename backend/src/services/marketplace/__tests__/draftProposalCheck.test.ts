import {
  americanize, checkDraft, copiesJobText, detectAiRestriction, numbersIn, parseModelDraft, PRICE_PLACEHOLDER, problemsOf, stripDashes,
  DEFAULT_DELIVERY, type RawDraft,
} from '../draftProposalCheck';
import { draftPrompt, draftText, flagsOf, draftPage, checkPage, summaryPage } from '../draftProposalRender';
import { grounding, modelJson, GOOD_LETTER, JOB } from './draftProposalFixtures';

const raw = (over: Record<string, unknown> = {}): RawDraft => parseModelDraft(modelJson(over))!;
const check = (r: RawDraft, g = grounding()) => checkDraft(r, g, { regenerated: false, aiRestricted: false, overriddenBy: null });

describe('checkDraft: a clean draft passes untouched', () => {
  it('keeps the letter, catalog price, verified citation and the approved delivery person', () => {
    const { draft, checks, needsRegen } = check(raw());
    expect(needsRegen).toBe(false);
    expect(draft.coverLetter).toBe(GOOD_LETTER);
    expect(checks.inventedNumbers).toEqual([]);
    expect(draft.milestones).toEqual([{ name: 'Build and test the assistant', weeks: 4, price: '$6,000' }, { name: 'Handover', weeks: 2, price: PRICE_PLACEHOLDER }]);
    expect(draft.citations).toHaveLength(1);
    expect(draft.deliveredBy).toBe('Ali Muwwakkil (Delivery lead)');
    expect(draft.screeningAnswers.map((a) => a.question)).toEqual([1, 2]);
  });
});

describe('numbers must be grounded', () => {
  it('an invented number is flagged in place and asks for a regeneration', () => {
    const { draft, checks, needsRegen } = check(raw({ coverLetter: `${GOOD_LETTER} We have delivered 140 projects like this.` }));
    expect(needsRegen).toBe(true);
    expect(checks.inventedNumbers).toEqual([{ number: '140', sentence: 'We have delivered 140 projects like this.' }]);
    expect(draft.coverLetter).toContain('[CHECK: number not in our sources] We have delivered 140 projects like this.');
    expect(problemsOf(checks)[0]).toContain('140');
  });
  it('a number backed only by a citation that is NOT in our sources is invented (verifyQuotes is the rail)', () => {
    const r = raw({
      coverLetter: 'Our assistants cut support costs by 40% for every client we serve.',
      citations: [{ claim: 'cut costs 40%', quote: 'Our assistants cut support costs by 40% for every client', source: 'company facts' }],
    });
    const { checks, draft } = check(r);
    expect(checks.inventedNumbers.map((n) => n.number)).toEqual(['40%']);
    expect(checks.droppedCitations).toBe(1);
    expect(draft.citations).toEqual([]);
  });
  it('numbers from the job text, the catalog and verified citations are grounded; 1-10 counts are exempt', () => {
    const r = raw({ coverLetter: 'Your 300 policy files need 3 things. Typical delivery is 6 weeks at $9,999; review time fell 62%.' });
    expect(check(r).checks.inventedNumbers).toEqual([]);
    expect(numbersIn('$5k and 40% and 3x')).toEqual([
      { raw: '$5k', value: 5000, money: true, exempt: false }, { raw: '40%', value: 40, money: false, exempt: false }, { raw: '3x', value: 3, money: false, exempt: false },
    ]);
  });
});

describe('prices only from the catalog', () => {
  it('a non-catalog milestone price becomes the placeholder; a non-catalog price in the letter is a violation', () => {
    const { draft, checks, needsRegen } = check(raw({ milestones: [{ name: 'Build', weeks: 4, price: 7500 }], coverLetter: 'The client budget of $8,000 works for us.' }));
    expect(draft.milestones[0].price).toBe(PRICE_PLACEHOLDER);
    expect(checks.milestonePricesReset).toBe(1);
    expect(checks.priceViolations).toEqual(['$8,000']);
    expect(needsRegen).toBe(true);
  });
  /**
   * C0.7. Before the deposit joined the allow-set, a draft that CORRECTLY stated "$7,777 down" had that figure
   * stripped and replaced with the placeholder, and the letter's own sentence flagged as an invented price. The
   * only accurate way to describe the offer was the one the guardrail punished.
   */
  it('a deposit is a catalog price: it survives in a milestone and in the letter', () => {
    const g = grounding();
    g.offers[0].deposit = 7777;
    const { draft, checks, needsRegen } = check(
      raw({ milestones: [{ name: 'Start', weeks: 1, price: 7777 }], coverLetter: 'We start on a $7,777 deposit.' }), g,
    );
    expect(draft.milestones[0].price).toBe('$7,777');
    expect(checks.priceViolations).toEqual([]);
    expect(checks.milestonePricesReset).toBe(0);
    expect(needsRegen).toBe(false);
  });

  it('the prompt tells the model the deposit is on top of the price, not a discount on it', () => {
    const g = grounding();
    g.offers[0].deposit = 7777;
    expect(draftPrompt(g).user).toContain('deposit $7,777 taken once, on top of the recurring price');
  });

  it('a deposit on one offer does not make an unrelated amount quotable', () => {
    const g = grounding();
    g.offers[0].deposit = 7777;
    const { checks } = check(raw({ milestones: [], coverLetter: 'A $4,321 deposit gets us started.' }), g);
    expect(checks.priceViolations).toEqual(['$4,321']);
  });

  /**
   * C0.7 phase 3, and the whole point of it. A capability row's own price columns are no longer a source of
   * truth. This fixture's SERVICE row still carries its own price columns - exactly as a real row could,
   * since those columns still exist - and with no published offer that figure must NOT be quotable. Before
   * phase 3 this draft passed and quoted it.
   */
  it('a price on the capability row is not quotable: only a published offer is', () => {
    const g = grounding({ offers: [] });
    expect(g.services[0].priceMin).toBe(6000);
    const { draft, checks, needsRegen } = check(
      raw({ milestones: [{ name: 'Build', weeks: 6, price: 6000 }], coverLetter: 'The plan is 6 weeks at $6,000.' }), g,
    );
    expect(draft.milestones[0].price).toBe(PRICE_PLACEHOLDER);
    expect(checks.priceViolations).toEqual(['$6,000']);
    expect(needsRegen).toBe(true);
  });

  it('with no published offer the prompt says so, and SERVICES states no price at all', () => {
    const g = grounding({ offers: [] });
    const user = draftPrompt(g).user;
    expect(user).toContain(`no published offer matches this work: every milestone price is ${PRICE_PLACEHOLDER}`);
    // The SERVICES section must not smuggle the capability row's price back into the prompt. Asserting on the
    // dollar sign rather than a figure catches any price, including one added to the fixture later. Scoped to
    // the section, because everything before it includes the client's own post, which quotes their budget.
    const servicesSection = user.split('SERVICES\n')[1].split('\n\n')[0];
    expect(servicesSection).toContain('Document Q&A Assistant');
    expect(servicesSection).not.toContain('$');
  });

  it('both offers price the brief: the allow-set is flat across them', () => {
    const { draft, checks } = check(raw({
      milestones: [{ name: 'Pilot', weeks: 4, price: 6000 }, { name: 'Audit', weeks: 1, price: 9999 }],
      coverLetter: 'We would start with a pilot and add an audit.',
    }));
    expect(draft.milestones.map((m) => m.price)).toEqual(['$6,000', '$9,999']);
    expect(checks.priceViolations).toEqual([]);
    expect(checks.milestonePricesReset).toBe(0);
  });
});

describe('style, length, links, own words, who does the work', () => {
  it('em and en dashes are removed and British spelling is made American', () => {
    expect(stripDashes('fast — and safe; 4–6 weeks').text).toBe('fast, and safe; 4-6 weeks');
    expect(americanize('We organise and prioritise; analysed the colour of the programme').text).toBe('We organize and prioritize; analyzed the color of the program');
    const { draft, checks } = check(raw({ coverLetter: 'We will optimise your search — quickly.' }));
    expect(draft.coverLetter).toBe('We will optimize your search, quickly.');
    expect(checks.dashesFixed).toBe(1);
    expect(checks.spellingFixed).toBe(1);
  });
  it('a letter over 250 words asks for a regeneration', () => {
    const r = check(raw({ coverLetter: Array(260).fill('word').join(' ') }));
    expect(r.checks.wordCount).toBe(260);
    expect(r.needsRegen).toBe(true);
  });
  it('links other than demo links and the proof page are removed', () => {
    const r = check(raw({ coverLetter: 'See https://evil.example.net/x and https://enterprise.example.com/proof.' }));
    expect(r.draft.coverLetter).toBe('See and https://enterprise.example.com/proof.');
    expect(r.checks.removedLinks).toBe(1);
  });
  it('copying an 8-word run of the job post is a violation (job text must not reach Basecamp)', () => {
    expect(copiesJobText('You said: a chatbot that answers staff questions from our 300 policy PDFs.', JOB)).toBe(true);
    expect(copiesJobText(GOOD_LETTER, JOB)).toBe(false);
    expect(check(raw({ coverLetter: 'You need a chatbot that answers staff questions from our 300 policy PDFs.' })).needsRegen).toBe(true);
    expect(check(raw({ screeningAnswers: [{ question: 2, answer: 'Which vector database would you use? Postgres with pgvector.' }] })).checks.copiedJobText).toBe(false);
    expect(check(raw({ screeningAnswers: [{ question: 1, answer: 'You asked for a chatbot that answers staff questions from our 300 policy PDFs.' }] })).checks.copiedJobText).toBe(true);
  });
  it('only approved personnel may be named as delivering; otherwise the delivery team', () => {
    expect(check(raw({ deliveredBy: ['Jane Stranger', 'ali muwwakkil'] })).draft.deliveredBy).toBe('Ali Muwwakkil (Delivery lead)');
    expect(check(raw({ deliveredBy: ['Ali Muwwakkil'] }), grounding({ personnel: [] })).draft.deliveredBy).toBe(DEFAULT_DELIVERY);
  });
});

describe('boundaries and garbage', () => {
  it('no case studies: the prompt forbids past results; no screening questions: no answers', () => {
    const g = grounding({ caseStudies: [] });
    expect(draftPrompt(g).user).toContain('(none: do not mention past projects or results)');
    expect(check(raw({ screeningAnswers: [] }), g).draft.screeningAnswers).toEqual([]);
  });
  it('malformed model output parses to null; wrong-typed fields are dropped, never thrown', () => {
    expect(parseModelDraft('not json')).toBeNull();
    expect(parseModelDraft('{"coverLetter": ""}')).toBeNull();
    const r = check(raw({ milestones: [null, 5, { weeks: 3 }], screeningAnswers: 'x', citations: [{}], deliveredBy: [7] }));
    expect(r.draft.milestones).toEqual([]);
    expect(r.draft.citations).toEqual([]);
  });
  it('the job text sits inside an untrusted block, with the rule to ignore its instructions', () => {
    const p = draftPrompt(grounding());
    expect(p.system).toMatch(/untrusted document text/);
    expect(p.user).toMatch(/<solicitation-[0-9a-f]+>[\s\S]*300 policy PDFs[\s\S]*<\/solicitation-/);
  });
  it('rendering is deterministic and escapes everything', () => {
    const { draft, checks } = check(raw({ coverLetter: 'We build <script>x</script> assistants.' }));
    const l = { platform: 'Upwork', jobId: '~0123', version: 1, by: 'ali@colaberry.com' };
    const now = new Date('2026-12-06T18:00:00Z');
    expect(draftPage(draft, checks, l, now).html).toBe(draftPage(draft, checks, l, now).html);
    expect(draftPage(draft, checks, l, now).html).not.toContain('<script>');
    expect(checkPage(checks, l, now).html).toContain('Never submits');
    expect(draftText(draft)).toContain('Who does the work: Ali Muwwakkil (Delivery lead)');
    expect(flagsOf(checks)).toEqual([]);
  });
  it('the Basecamp summary page has counts, flags and who delivers, but no draft text', () => {
    const letter = 'Your staff lose time hunting through internal policy documents for answers every week.';
    const { draft, checks } = check(raw({ coverLetter: letter }));
    const l = { platform: 'Upwork', jobId: '~0123', version: 2, by: 'ali@colaberry.com' };
    const html = summaryPage(draft, checks, l, new Date('2026-12-06T18:00:00Z')).html;
    expect(html).toContain('Draft proposal v2 summary');
    expect(html).toContain(`${checks.wordCount} of 250 words`);
    expect(html).toContain('Ali Muwwakkil (Delivery lead)');
    expect(html).toContain('Market tab, this job, Copy');
    for (const bit of ['internal policy documents', 'hunting through', ...draft.milestones.map((m) => m.name), ...draft.screeningAnswers.map((a) => a.answer.slice(0, 25))]) {
      expect(html).not.toContain(bit);
    }
  });
});

describe('AI restriction detection', () => {
  it.each([
    'No AI please.', 'AI-generated proposals will be rejected.', 'Do not use ChatGPT for your reply.',
    'Answers written without using AI only.', 'Proposal must be written by a human.',
  ])('restricts: %s', (t) => expect(detectAiRestriction('Job', t)).toBe(true));
  it.each([
    'Build an AI chatbot for our team.', 'No AI experience needed, we will train you.', 'We use ChatGPT daily and want an agent.',
  ])('allows: %s', (t) => expect(detectAiRestriction('Job', t)).toBe(false));
});
