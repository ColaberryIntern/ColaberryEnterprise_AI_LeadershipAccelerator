import { briefPage } from '../../board/boardBriefHtml';
import {
  budgetText, EXCERPT_CHARS, loadMarketplaceBrief, marketplaceBriefPage, marketplaceBriefSubject, priceRange, risks, safeHref, suggestedApproach,
  type BriefLoadDeps, type BriefService, type MarketplaceBriefData,
} from '../marketplaceBrief';
import type { Opportunity } from '../opportunityRepo';

/** MK2.2: one page, every section present or "None", everything escaped, Central time, identical on re-render. */
const NOW = new Date('2026-12-06T18:00:00.000Z'); // 12:00 PM Central
const op = (o: Partial<Opportunity> = {}): Opportunity => ({
  id: 'op1', source: 'upwork', sourceJobId: '~0123', url: 'https://www.upwork.com/jobs/~0123', title: 'Fake RAG assistant for a law firm',
  description: 'We need a retrieval assistant over 4,000 contracts.', budgetType: 'fixed', budgetMin: 6000, budgetMax: 6000,
  client: { payment_verified: true, total_spent: 25000, hire_rate: 80, reviews: 4.9 }, skills: ['LLM', 'Python'], proposalsCount: 4,
  postedAt: new Date('2026-12-06T16:00:00.000Z'), status: 'scored', score: 74, band: 'go',
  scoreBreakdown: [{ factor: 'service_fit', points: 35, max: 35, reason: 'strong: 12 keyword hits' }, { factor: 'budget', points: 20, max: 20, reason: 'Fixed $6,000' }],
  matchedServiceIds: ['s1'], matchedCaseStudyIds: ['c1'], bcListId: null, bcListUrl: null, pulledBy: 'ali@colaberry.com',
  createdAt: new Date('2026-12-06T16:30:00.000Z'), updatedAt: NOW, contentFetchedAt: NOW, contentPurgedAt: null, contentExpired: false, ...o,
});
const svc = (o: Partial<BriefService> = {}): BriefService => ({ id: 's1', name: 'RAG Assistant Build', description: 'A private retrieval assistant over your documents. Deployed in your cloud.',
  priceMin: 5000, priceMax: 12000, priceUnit: 'project', typicalWeeks: 4, demoUrl: 'https://demo.example.com/rag', ...o });
const data = (o: Partial<MarketplaceBriefData> = {}): MarketplaceBriefData => ({
  opportunity: op(), services: [svc()], caseStudies: [{ id: 'c1', title: 'Contract search for a fake firm', url: 'https://enterprise.colaberry.ai/admin/case-studies/c1' }],
  events: [{ fromStatus: 'new', toStatus: 'scored', actor: 'scorer', at: new Date('2026-12-06T16:31:00.000Z'), note: 'score 74 (go)' }], ...o,
});

describe('the page', () => {
  it('a full opportunity has every section, the verdict as headline, and the job link', () => {
    const r = marketplaceBriefPage(data(), NOW);
    expect(r.title).toBe('Upwork job: Fake RAG assistant for a law firm');
    expect(r.headline).toBe('Go at 74/100. Status: Scored.');
    for (const h of ['The job', 'Why this score', 'Matched services', 'Confirmed case studies', 'Suggested approach', 'Risks', 'Timeline (Central)']) expect(r.html).toContain(`<h2>${h}</h2>`);
    expect(r.html).toContain('$5,000 to $12,000 per project, about 4 weeks');
    expect(r.html).toContain('href="https://www.upwork.com/jobs/~0123"');
    expect(r.html).toContain('Service fit</td><td>35 of 35');
    expect(r.html).toContain('The system never submits');
  });
  it('times are Central: the footer, the timeline and the posted time', () => {
    const r = marketplaceBriefPage(data(), NOW);
    expect(r.html).toContain('Brief as of Dec 6, 2026, 12:00 PM (Central)');
    expect(r.html).toContain('Dec 6, 2026, 10:31 AM: Scored (scorer), score 74 (go)');
    expect(r.html).toContain('posted Dec 6, 2026, 10:00 AM');
  });
  it('no matches: services, case studies and approach say None, never vanish', () => {
    const r = marketplaceBriefPage(data({ opportunity: op({ matchedServiceIds: [], matchedCaseStudyIds: [], score: null, band: null, scoreBreakdown: null, status: 'new' }), services: [], caseStudies: [], events: [] }), NOW);
    expect(r.html).toContain('None. No service in the catalog matched this job.');
    expect(r.html).toMatch(/<h2>Confirmed case studies<\/h2><p>None\.<\/p>/);
    expect(r.html).toMatch(/<h2>Suggested approach<\/h2><p>None\.<\/p>/);
    expect(r.html).toContain('Not scored yet.');
    expect(r.headline).toBe('Not scored yet. Status: Stored.');
  });
  it('an injected script in the title, description, skills or a case study renders as text', () => {
    const evil = '<script>alert(1)</script>"><img src=x onerror=alert(2)>';
    const r = marketplaceBriefPage(data({ opportunity: op({ title: evil, description: evil, skills: [evil] }), caseStudies: [{ id: 'c1', title: evil, url: 'https://x.example' }] }), NOW);
    expect(r.html).not.toMatch(/<script>|<img /i);
    expect(r.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('a javascript: or data: link is never a link', () => {
    const r = marketplaceBriefPage(data({ opportunity: op({ url: 'javascript:alert(1)' }), services: [svc({ demoUrl: 'data:text/html,x' })], caseStudies: [{ id: 'c1', title: 'T', url: 'javascript:x' }] }), NOW);
    expect(r.html).not.toMatch(/href="(javascript|data):/i);
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://a.example/?q="x"')).toBe('https://a.example/?q=%22x%22');
  });
  it('a 50,000-character description is excerpted to 1,200 characters with a link to the full job', () => {
    const long = 'a'.repeat(50_000);
    const r = marketplaceBriefPage(data({ opportunity: op({ description: long }) }), NOW);
    expect(r.html).toContain(`${'a'.repeat(EXCERPT_CHARS)}…`);
    expect(r.html).not.toContain('a'.repeat(EXCERPT_CHARS + 1));
    expect(r.html).toContain('Read the full job (excerpt above)');
  });
  it('expired job text: the page says so instead of showing it', () => {
    const r = marketplaceBriefPage(data({ opportunity: op({ contentExpired: true, description: null }) }), NOW);
    expect(r.html).toContain('deleted 24 hours after it arrived');
  });
  it('the same input renders identical HTML', () => {
    expect(marketplaceBriefPage(data(), NOW).html).toBe(marketplaceBriefPage(data(), NOW).html);
  });
  it('plugs into the board Brief as a BriefSubject: the Basecamp poster renders the basecamp copy (our data only)', () => {
    expect(briefPage(marketplaceBriefSubject(data()), NOW)).toEqual(marketplaceBriefPage(data(), NOW, 'basecamp'));
  });
});

describe('the parts', () => {
  it('prices: a range, one price, from, up to, and not priced yet', () => {
    expect(priceRange(svc())).toBe('$5,000 to $12,000 per project');
    expect(priceRange(svc({ priceMin: 9000, priceMax: 9000, priceUnit: 'month' }))).toBe('$9,000 per month');
    expect(priceRange(svc({ priceMax: null }))).toBe('from $5,000 per project');
    expect(priceRange(svc({ priceMin: null, priceUnit: null }))).toBe('up to $12,000');
    expect(priceRange(svc({ priceMin: null, priceMax: null }))).toBe('not priced yet');
  });

  /**
   * C0.7. The deposit rides on the SAME string as the recurring price because every caller renders only this one
   * value: a separate field would have to be remembered in each of them, and the caller that forgot would quote a
   * monthly fee with a five-figure charge missing. That is the failure this field was added to prevent.
   */
  it('prices: a deposit is stated alongside the recurring price, and a cohort reads per person', () => {
    expect(priceRange(svc({ deposit: 7777 }))).toBe('$5,000 to $12,000 per project after $7,777 down');
    expect(priceRange(svc({ priceMin: 888, priceMax: 888, priceUnit: 'month', deposit: 7777 }))).toBe('$888 per month after $7,777 down');
    expect(priceRange(svc({ priceMin: 1111, priceMax: 1111, priceUnit: 'person' }))).toBe('$1,111 per person');
    expect(priceRange(svc({ priceMin: null, priceMax: null, deposit: 7777 }))).toBe('$7,777 down, nothing recurring');
    expect(priceRange(svc({ priceMin: null, priceMax: null, deposit: null }))).toBe('not priced yet');
    expect(marketplaceBriefPage(data({ services: [svc({ priceMin: null, priceMax: null, typicalWeeks: null })] }), NOW).html).toContain('RAG Assistant Build</b>: not priced yet');
  });
  it('budget text for fixed, hourly, range and unstated', () => {
    expect(budgetText({ budgetType: 'fixed', budgetMin: 6000, budgetMax: 6000 })).toBe('$6,000 fixed');
    expect(budgetText({ budgetType: 'hourly', budgetMin: 40, budgetMax: 60 })).toBe('$40 to $60/hr');
    expect(budgetText({ budgetType: 'unknown', budgetMin: null, budgetMax: null })).toBe('not stated');
  });
  it('approach: exactly three bullets from the services, padded with proof and a milestone', () => {
    const a = suggestedApproach([svc()], [{ id: 'c1', title: 'Contract search', url: 'https://x.example' }]);
    expect(a).toEqual(['Lead with RAG Assistant Build: A private retrieval assistant over your documents.', 'Show proof: Contract search.', 'Offer a fixed first milestone, with delivery in about 4 weeks.']);
    expect(suggestedApproach([svc({ id: 'a' }), svc({ id: 'b' }), svc({ id: 'c' }), svc({ id: 'd' })], [])).toHaveLength(3);
    expect(suggestedApproach([], [])).toEqual([]);
  });
  it('risks: unstated budget, weak client, many proposals; none for a strong job', () => {
    expect(risks(op())).toEqual([]);
    expect(risks(op({ budgetMin: null, budgetMax: null, client: { payment_verified: false, hire_rate: 20, total_spent: 0 }, proposalsCount: 35 }))).toEqual([
      'Budget not stated.', 'Payment method not verified.', 'Client hires on 20% of jobs.', 'Client has spent under $1,000 on the platform.', '35 proposals already.']);
    expect(risks(op({ client: null }))).toContain('No client information.');
  });
});

describe('loadMarketplaceBrief', () => {
  const deps = (o: Partial<BriefLoadDeps> = {}): BriefLoadDeps => ({
    opportunity: jest.fn().mockResolvedValue(op({ matchedServiceIds: ['s2', 's1'] })),
    services: jest.fn().mockResolvedValue([svc({ id: 's1' }), svc({ id: 's2', name: 'Second' })]),
    caseStudies: jest.fn().mockResolvedValue([]), events: jest.fn().mockResolvedValue([]), ...o,
  });
  it('null for an unknown id, and nothing else is read', async () => {
    const d = deps({ opportunity: jest.fn().mockResolvedValue(null) });
    expect(await loadMarketplaceBrief('x', d)).toBeNull();
    expect(d.services).not.toHaveBeenCalled();
  });
  it('keeps the scorer order and drops ids that no longer exist', async () => {
    const r = await loadMarketplaceBrief('op1', deps({ services: jest.fn().mockResolvedValue([svc({ id: 's1' })]) }));
    expect(r!.services.map((s) => s.id)).toEqual(['s1']);
    const r2 = await loadMarketplaceBrief('op1', deps());
    expect(r2!.services.map((s) => s.id)).toEqual(['s2', 's1']);
  });
  it('no matches: no service or case-study query at all', async () => {
    const d = deps({ opportunity: jest.fn().mockResolvedValue(op({ matchedServiceIds: [], matchedCaseStudyIds: [] })) });
    await loadMarketplaceBrief('op1', d);
    expect(d.services).not.toHaveBeenCalled();
    expect(d.caseStudies).not.toHaveBeenCalled();
  });
  it('a read failure propagates (the route logs it)', async () => {
    await expect(loadMarketplaceBrief('op1', deps({ events: jest.fn().mockRejectedValue(new Error('db down')) }))).rejects.toThrow('db down');
  });
});
