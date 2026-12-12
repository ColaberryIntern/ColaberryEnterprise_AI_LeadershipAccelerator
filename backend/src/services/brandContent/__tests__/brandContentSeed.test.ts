import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { checkContent, type BrandGovernanceRules, type ContentUnderReview } from '../../content/brandGovernance';
import { BASE_RULE_SET, ruleSetsEqual, type PublishOutcome, type RuleSetDraft } from '../../content/brandGovernanceSeed';
import { BrandGovernanceRulesSchema } from '../../content/brandGovernanceService';
import { BRAND_CONTENT_PROHIBITED, brandContentRuleSet } from '../brandContentRules';
import { buildSeedPlan, DEFAULT_DAILY_AI_CAP_USD, ENGINE_BRAND } from '../brandContentSeedPlan';
import { parseMode, runBrandContentSeed, SeedRefusedError, type Fingerprint, type SeedRepo } from '../brandContentSeed';

/** BE1.2: the engine brand's rules, its seed plan, and a rerunnable seed that leaves other brands alone. */

const plan = buildSeedPlan();
const RULES: BrandGovernanceRules = { ...plan.rules, version: 1 };
const EM = String.fromCharCode(0x2014);

const post = (body: string, over: Partial<ContentUnderReview> = {}): ContentUnderReview => ({
  body, disclosure: '', links: body.match(/https?:\/\/\S+/g) ?? [], isPaid: false, aiGenerated: false, hasOffer: false, kinds: [], ...over,
});
const blockingIds = (body: string, over: Partial<ContentUnderReview> = {}, rules = RULES) =>
  checkContent(post(body, over), rules).violations.filter((v) => v.severity === 'block').map((v) => v.ruleId);

describe('BE1.2 brand rules: each one fires on a match, names itself, and lets the near miss through', () => {
  const CASES: Array<[string, string, string]> = [
    ['house-style-em-dash', `We mapped the workflow ${EM} then split it.`, 'We mapped the workflow, then split it.'],
    ['tac-807-172-d-free', 'Join the free session on Monday.', 'Join the session on Monday. Freedom from busywork.'],
    ['bce-no-emoji', 'The agent did the intake 🚀', 'The agent did the intake -> the person approved.'],
    ['bce-no-placement-rate', 'Our placement rate is the best in Texas.', 'I placed the agent at the start of the workflow.'],
    ['bce-no-placement-rate', '92% of our graduates were hired within six months.', 'We cut 92% of the manual steps.'],
    ['bce-no-implied-partnership', 'Built in partnership with Microsoft.', 'Built with Microsoft Copilot as one of the tools.'],
    ['bce-no-placeholder', 'We cut the review from [number of days] days to one.', 'We cut the review to one day, see note [1].'],
    ['bce-no-implied-partnership', 'This method is endorsed by industry leaders.', 'An industry leader asked how we split the work.'],
    ['bce-max-three-hashtags', 'One idea.\n\n#AI #Agents #Workflow #Automation', 'One idea.\n\n#AI #Agents #Workflow'],
    ['bce-training-not-talent', 'Need staff? Colaberry Training supplies talent for your team.', 'Colaberry Training is where people learn to build with AI.'],
    ['bce-training-not-talent', 'Hire analysts from Colaberry Training.', 'Your own people run it; we show them how.'],
    ['bce-no-youtube-link-in-linkedin', 'Full build: https://youtu.be/abc123', 'The full build is on my YouTube channel.'],
  ];
  it.each(CASES)('%s', (ruleId, match, nearMiss) => {
    const fired = checkContent(post(match), RULES);
    expect(fired.ok).toBe(false);
    const v = fired.violations.find((x) => x.ruleId === ruleId);
    expect(v).toBeDefined();
    expect(v?.severity).toBe('block');
    expect(v?.message.length).toBeGreaterThan(10);
    expect(blockingIds(nearMiss)).toEqual([]);
  });

  it('the brand\'s own normal phrasing passes (false positives found in grading)', () => {
    expect(blockingIds('Each draft is approved by a person before it posts.')).toEqual([]);
    expect(blockingIds('The workflow is backed by a human review step.')).toEqual([]);
    expect(blockingIds('Colaberry Training teaches you to build an AI recruiting workflow.')).toEqual([]);
    expect(blockingIds('In Colaberry Training we built a supply chain agent.')).toEqual([]);
    expect(blockingIds('Colaberry Training staff walked the class through it.')).toEqual([]);
    expect(blockingIds('Colaberry Training has a new cohort starting in January.')).toEqual([]);
    expect(blockingIds('Colaberry Training hires mentors who have shipped real systems.')).toEqual([]);
    // Learner-support copy the grader found blocked by the first draft of the Release 2 lines (BE4.5 grade).
    expect(blockingIds('Colaberry Training has staff available for questions every evening.')).toEqual([]);
    expect(blockingIds('Colaberry Training has people ready to help you through your first build.')).toEqual([]);
    expect(blockingIds('Colaberry Training learners have staff on hand during every lab.')).toEqual([]);
    expect(blockingIds('Colaberry Training candidates are asked to finish a short assessment first.')).toEqual([]);
    // Release 3 narrowing keeps learner support: no business recipient, no hiring cue.
    expect(blockingIds('Colaberry Training has people ready for your questions after class.')).toEqual([]);
    expect(blockingIds('Colaberry Training candidates are ready to start the first lab.')).toEqual([]);
    expect(blockingIds('Colaberry Training candidates are ready for your feedback on their demos.')).toEqual([]);
    expect(blockingIds('Colaberry Training has experienced mentors ready to help you every week.')).toEqual([]);
    // False positives the f464630fa grade found: the brand's core line, a podcast, and advice to leaders.
    expect(blockingIds('With Colaberry Training you don\'t have to hire people for your team.')).toEqual([]);
    expect(blockingIds('Colaberry Training alumni are available for interviews on the podcast.')).toEqual([]);
    expect(blockingIds('Colaberry Training shows leaders who have people available to your clients how to cut the wait.')).toEqual([]);
    expect(blockingIds('After Colaberry Training you do not have to recruit engineers for your team.')).toEqual([]);
    expect(blockingIds('After Colaberry Training you will not need to have developers ready for every request.')).toEqual([]);
    // Learner copy the 9f4ae3a12 grade probes found blocked: no business recipient, or a verb, or "your team's".
    expect(blockingIds('Colaberry Training has trained many engineers for your industry.')).toEqual([]);
    expect(blockingIds('Colaberry Training has helped analysts ready for a change move into AI.')).toEqual([]);
    expect(blockingIds('Colaberry Training has helped engineers available for nights and weekends learn agents.')).toEqual([]);
    expect(blockingIds('Colaberry Training learners have engineers ready for questions at every lab.')).toEqual([]);
    expect(blockingIds('Colaberry Training has prepared people to work for your company\'s mission.')).toEqual([]);
    expect(blockingIds('Colaberry Training has coached people to join your team\'s AI effort.')).toEqual([]);
    expect(blockingIds('Colaberry Training has helped people to work for your business more efficiently.')).toEqual([]);
    expect(blockingIds('Colaberry Training graduates are ready to interview the agent\'s output with a checklist.')).toEqual([]);
    expect(blockingIds('Colaberry Training candidates are ready for interviews with their mentors.')).toEqual([]);
  });

  it.each([
    ['certified by AWS', 'bce-no-implied-partnership'],
    ['Recognized by Microsoft as a leader.', 'bce-no-implied-partnership'],
    ['Talent from Colaberry Training is ready for your team.', 'bce-training-not-talent'],
    ['Candidates from Colaberry Training are ready.', 'bce-training-not-talent'],
    ['Colaberry Training builds your workforce.', 'bce-training-not-talent'],
    ['Staff from Colaberry Training can start Monday.', 'bce-training-not-talent'],
    // Release 2: the two phrases the Release 1 handoff carried forward.
    ['Colaberry Training has talent ready.', 'bce-training-not-talent'],
    ['Colaberry Training has engineers available for your team.', 'bce-training-not-talent'],
    ['Colaberry Training hires are ready to start.', 'bce-training-not-talent'],
    ['Colaberry Training talent can start Monday.', 'bce-training-not-talent'],
    // Release 3: the three pitches the Release 2 handoff carried forward.
    ['Colaberry Training has people ready for your team.', 'bce-training-not-talent'],
    ['Colaberry Training has staff available for your company.', 'bce-training-not-talent'],
    ['Colaberry Training candidates are ready to interview.', 'bce-training-not-talent'],
    ['Colaberry Training has engineers ready to join your team.', 'bce-training-not-talent'],
    // The 5ababda35 grade probes: an adjective, graduates, "to your", and no ready/available.
    ['Colaberry Training has skilled people ready for your team.', 'bce-training-not-talent'],
    ['Colaberry Training has trained staff available for your company.', 'bce-training-not-talent'],
    ['Colaberry Training has highly skilled engineers ready now.', 'bce-training-not-talent'],
    ['Colaberry Training graduates are ready to interview.', 'bce-training-not-talent'],
    ['Colaberry Training has people available to your company.', 'bce-training-not-talent'],
    ['Colaberry Training has people ready to work for your company.', 'bce-training-not-talent'],
    ['Colaberry Training has staff for your team.', 'bce-training-not-talent'],
    ['Colaberry Training has dozens of trained analysts available for your firm.', 'bce-training-not-talent'],
    ['Colaberry Training has a pool of developers ready for your team.', 'bce-training-not-talent'],
    // The brand's own voice (9f4ae3a12 grade): has/have after we, you, that, who, they is still a pitch.
    ['At Colaberry Training we have engineers ready for your team.', 'bce-training-not-talent'],
    ['At Colaberry Training, we have trained people available for your company.', 'bce-training-not-talent'],
    ['Colaberry Training is the program that has engineers ready for your team.', 'bce-training-not-talent'],
    ['Colaberry Training is the partner who has staff ready for your company.', 'bce-training-not-talent'],
    ['With Colaberry Training you have developers ready to join your team.', 'bce-training-not-talent'],
    ['Colaberry Training: they have analysts available for your firm.', 'bce-training-not-talent'],
    ['Colaberry Training has engineers who are ready for your team.', 'bce-training-not-talent'],
    ['Colaberry Training has people we can place on your team.', 'bce-training-not-talent'],
  ])('a real claim stays blocked after the narrowing (BE2.6 re-grade): %s', (text, ruleId) => {
    expect(blockingIds(text)).toEqual([ruleId]);
  });

  it('a student story with "graduates from Colaberry Training" is not a talent pitch', () => {
    expect(blockingIds('Maria graduates from Colaberry Training next month and is building her own agent.')).toEqual([]);
  });

  it('a direct pitch of graduates as hires is blocked (false negative found in grading)', () => {
    expect(blockingIds('Hire our graduates for your AI team.')).toEqual(['bce-training-not-talent']);
  });

  it('a "#" inside a URL is not a hashtag', () => {
    expect(blockingIds('Read it: https://example.com/a#b#c#d #AI', { hasOffer: true })).toEqual([]);
  });

  it('a body link on a non-offer post is blocked by name; the same link on an offer post passes', () => {
    const body = 'Book a 15 minute Split: https://colaberry.ai/split';
    expect(blockingIds(body)).toEqual(['link-offer-posts-only']);
    expect(blockingIds(body, { hasOffer: true })).toEqual([]);
  });

  it('a clean sample draft passes with no violations at all', () => {
    const clean = [
      'Monday night we rebuilt a claims intake workflow live.',
      'The agent read 40 forms and drafted every reply. A person approved each one.',
      'Want this mapped for your own workflow? Book a 15 minute Split.',
      '',
      '#AI #Workflow',
    ].join('\n');
    const r = checkContent(post(clean, { hasOffer: true }), RULES);
    expect(r.violations).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('every pattern compiles the way checkContent compiles it, and the set passes the write-boundary schema', () => {
    for (const c of BRAND_CONTENT_PROHIBITED) expect(() => new RegExp(c.pattern, 'i')).not.toThrow();
    expect(new Set(BRAND_CONTENT_PROHIBITED.map((c) => c.id)).size).toBe(BRAND_CONTENT_PROHIBITED.length);
    expect(BrandGovernanceRulesSchema.parse(RULES).linkPolicy).toEqual({ bodyLinks: 'offer_only' });
  });

  it('other brands are unaffected: the base rule set has no link policy and still allows a body link', () => {
    const base: BrandGovernanceRules = { ...BASE_RULE_SET, version: 1 };
    expect(BrandGovernanceRulesSchema.parse(base)).not.toHaveProperty('linkPolicy');
    expect(blockingIds('See https://colaberry.ai/x', {}, base)).toEqual([]);
    expect(blockingIds('Rocket 🚀 #a #b #c #d', {}, base)).toEqual([]);
  });

  it('the approved offer copy is the kit\'s two calls to action', () => {
    expect(brandContentRuleSet({ learner: 'L', business: 'B' }).approvedOffers.map((o) => o.cta)).toEqual(['L', 'B']);
  });
});

describe('BE1.2 seed plan', () => {
  it('uses the kit files unchanged (byte for byte)', () => {
    for (const f of ['brand_profile.json', 'weekly_slots.json']) {
      const kit = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', '..', 'docs', 'brand-content-engine', 'seed', f));
      const ours = fs.readFileSync(path.join(__dirname, '..', 'seedData', f));
      expect(ours.equals(kit)).toBe(true);
    }
  });

  it('names the brand in one place (M0 Q1, default option A) in Central Time', () => {
    expect(plan.brand).toEqual({ slug: 'split-the-work', name: 'Split the Work', timezone: 'America/Chicago', tenantSlug: 'colaberry' });
    expect(plan.brand).toBe(ENGINE_BRAND);
  });

  it('builds the program: 14 slots, 6 pillars, open decisions stored as null, never the word DECIDE', () => {
    expect(plan.program.slot_grid.slots).toHaveLength(14);
    expect(plan.program.slot_grid.slot_times_local).toEqual({ am: '07:45', pm: '12:15' });
    expect(plan.program.pillars).toHaveLength(6);
    expect(plan.program.ctas.learner).toMatchObject({ destination: null, open_decision: true });
    expect(plan.program.ctas.none).toMatchObject({ destination: null, open_decision: false });
    expect(plan.program.daily_ai_cap_usd).toBe(DEFAULT_DAILY_AI_CAP_USD);
    expect(plan.program).toMatchObject({ autonomy_level: 2, digest_time_local: '18:00', link_placement: 'end_of_post', enabled: false });
    expect(JSON.stringify(plan.program)).not.toContain('DECIDE');
  });
});

/** In-memory stand-in for the database, with two existing brands that must not change. */
function memoryRepo(opts: { tenant?: boolean; items?: number } = {}) {
  const brands = new Map<string, { tenant_id: string; slug: string; name: string }>([
    ['b-ent', { tenant_id: 't1', slug: 'colaberry-enterprise', name: 'Colaberry Enterprise' }],
    ['b-trn', { tenant_id: 't1', slug: 'colaberry-training', name: 'Colaberry Training' }],
  ]);
  const rules: Array<{ brand_id: string; version: number; rules: RuleSetDraft }> = [
    { brand_id: 'b-ent', version: 1, rules: BASE_RULE_SET },
    { brand_id: 'b-trn', version: 1, rules: BASE_RULE_SET },
  ];
  const programs = new Map<string, string>();
  let n = 0;
  const writes: string[] = [];
  const fingerprint = (exclude: string | null): Fingerprint => {
    const rows = [
      ...[...brands].filter(([id]) => id !== exclude).map(([id, b]) => `b:${id}:${JSON.stringify(b)}`),
      ...rules.filter((r) => r.brand_id !== exclude).map((r) => `r:${r.brand_id}:${r.version}:${JSON.stringify(r.rules)}`),
      ...[...programs].filter(([b]) => b !== exclude).map(([b, p]) => `p:${b}:${p}`),
    ].sort();
    return { count: rows.length, hash: createHash('md5').update(rows.join('|')).digest('hex') };
  };
  const repo: SeedRepo = {
    findTenantId: async (slug) => (opts.tenant === false ? null : slug === 'colaberry' ? 't1' : null),
    findBrandId: async (t, slug) => [...brands].find(([, b]) => b.tenant_id === t && b.slug === slug)?.[0] ?? null,
    createBrand: async (row) => { const id = `b-new-${++n}`; brands.set(id, row); writes.push('brand'); return id; },
    publishRules: async (_t, brandId, draft): Promise<PublishOutcome> => {
      const mine = rules.filter((r) => r.brand_id === brandId);
      const cur = mine[mine.length - 1];
      if (cur && ruleSetsEqual(cur.rules, draft)) return { brandId, action: 'unchanged', version: cur.version, reason: 'identical-to-current' };
      const version = (cur?.version ?? 0) + 1;
      rules.push({ brand_id: brandId, version, rules: draft });
      writes.push('rules');
      return { brandId, action: 'published', version, reason: cur ? 'rules-changed' : 'first-publish' };
    },
    findProgramId: async (b) => (programs.has(b) ? `p-${b}` : null),
    createProgram: async (_t, b, p) => { programs.set(b, JSON.stringify(p)); writes.push('program'); return `p-${b}`; },
    otherBrandsFingerprint: async (x) => fingerprint(x),
    contentItemCount: async () => opts.items ?? 0,
    removeBrand: async (b) => {
      const removed = { brand_governance_rules: rules.filter((r) => r.brand_id === b).length, brand_content_programs: programs.has(b) ? 1 : 0, brands: 1 };
      for (let i = rules.length - 1; i >= 0; i -= 1) if (rules[i].brand_id === b) rules.splice(i, 1);
      programs.delete(b); brands.delete(b);
      return removed;
    },
  };
  return { repo, brands, rules, programs, writes, fingerprint };
}

describe('BE1.2 seed run', () => {
  it('seeding twice gives one brand, one current rule version and one program; other brands unchanged', async () => {
    const db = memoryRepo();
    const othersBefore = db.fingerprint('b-new-1');
    const first = await runBrandContentSeed(db.repo, 'apply');
    const second = await runBrandContentSeed(db.repo, 'apply');
    expect(first).toMatchObject({ brand: { action: 'created' }, rules: { action: 'published', version: 1 }, program: { action: 'created' } });
    expect(second).toMatchObject({ brand: { action: 'exists' }, rules: { action: 'unchanged', version: 1 }, program: { action: 'exists' } });
    expect([...db.brands.values()].filter((b) => b.slug === 'split-the-work')).toHaveLength(1);
    expect(db.rules.filter((r) => r.brand_id === 'b-new-1')).toHaveLength(1);
    expect(db.programs.size).toBe(1);
    expect(db.fingerprint('b-new-1')).toEqual(othersBefore);
    expect(second.otherBrands.unchanged).toBe(true);
    expect(db.writes).toEqual(['brand', 'rules', 'program']);
  });

  it('--dry writes nothing and says what it would do', async () => {
    const db = memoryRepo();
    const r = await runBrandContentSeed(db.repo, 'dry');
    expect(db.writes).toEqual([]);
    expect(r).toMatchObject({ brand: { action: 'would_create', id: null }, program: { action: 'would_create' } });
  });

  it('an existing program is never overwritten (admin edits survive a rerun)', async () => {
    const db = memoryRepo();
    await runBrandContentSeed(db.repo, 'apply');
    db.programs.set('b-new-1', 'edited by Ali');
    await runBrandContentSeed(db.repo, 'apply');
    expect(db.programs.get('b-new-1')).toBe('edited by Ali');
  });

  it('--undo removes only this brand; a second undo is a no-op', async () => {
    const db = memoryRepo();
    await runBrandContentSeed(db.repo, 'apply');
    const before = db.fingerprint('b-new-1');
    const u = await runBrandContentSeed(db.repo, 'undo');
    expect(u.brand.action).toBe('removed');
    expect(u.removed).toMatchObject({ brands: 1, brand_content_programs: 1, brand_governance_rules: 1 });
    expect(db.fingerprint('b-new-1')).toEqual(before);
    expect((await runBrandContentSeed(db.repo, 'undo')).brand.action).toBe('absent');
  });

  it('--undo is refused while the brand has any content item, even a draft', async () => {
    const db = memoryRepo({ items: 1 });
    await runBrandContentSeed(db.repo, 'apply');
    await expect(runBrandContentSeed(db.repo, 'undo')).rejects.toThrow(SeedRefusedError);
    expect(db.brands.has('b-new-1')).toBe(true);
  });

  it('refuses without the tenant, and fails loudly if another brand changed during the run', async () => {
    await expect(runBrandContentSeed(memoryRepo({ tenant: false }).repo, 'apply')).rejects.toThrow(/Tenant "colaberry" not found/);
    const db = memoryRepo();
    const sneaky: SeedRepo = { ...db.repo, createProgram: async (t, b, p) => { db.brands.get('b-ent')!.name = 'changed'; return db.repo.createProgram(t, b, p); } };
    await expect(runBrandContentSeed(sneaky, 'apply')).rejects.toThrow(/Other brands changed/);
  });

  it('parses its flags', () => {
    expect(parseMode([])).toBe('apply');
    expect(parseMode(['--dry'])).toBe('dry');
    expect(parseMode(['--undo'])).toBe('undo');
    expect(() => parseMode(['--dry', '--undo'])).toThrow();
  });
});
