import { decideTransition, sendTransition, handoverTransition, pauseAllowed, firstStop, canRequestAsManager, customKey, ProposalRefused, type Actor, type ProposalState } from '../capabilityProposals';
import { parseResearchCapabilities } from '../researchCapabilities';
import { normalizeScore, applyOverride, scoreProposal, ScoreUnavailable, QUESTIONS } from '../capabilityScore';
import { draftCapability, draftSummary } from '../capabilityDraft';

const NO_ROLE = ['website'];
const intern: Actor = { email: 'sarbjit@x.com', managerDomains: [], buildDomains: ['marketing'], finalApprover: false };
const mgr: Actor = { email: 'sohail@colaberry.com', managerDomains: ['marketing'], buildDomains: [], finalApprover: false };
const otherMgr: Actor = { email: 'ram@colaberry.com', managerDomains: ['sales'], buildDomains: [], finalApprover: false };
const ali: Actor = { email: 'ali@colaberry.com', managerDomains: [], buildDomains: [], finalApprover: true };
const p = (status: ProposalState['status'], domainKey = 'marketing', proposedBy = 'sarbjit@x.com'): ProposalState => ({ id: 'p1', domainKey, status, proposedBy });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as ProposalRefused).status; } return 0; };

describe('capability approval chain (AB1.2)', () => {
  it('path A: draft -> with_manager -> with_ali -> approved', () => {
    expect(sendTransition(intern, p('draft'), NO_ROLE)).toEqual({ next: 'with_manager', stage: 'send' });
    expect(decideTransition(mgr, p('with_manager'), 'approve', '')).toEqual({ next: 'with_ali', stage: 'manager' });
    expect(decideTransition(ali, p('with_ali'), 'approve', '')).toEqual({ next: 'approved', stage: 'final' });
  });
  it('a domain no role covers goes straight to Ali', () => {
    expect(firstStop('website', NO_ROLE)).toBe('with_ali');
    expect(sendTransition({ ...intern, buildDomains: ['website'] }, p('draft', 'website'), NO_ROLE)).toEqual({ next: 'with_ali', stage: 'send' });
    expect(code(() => sendTransition(intern, p('draft', 'website'), NO_ROLE))).toBe(403); // not their domain
  });
  it('a sent-back proposal can be sent again; one already on its way changes nothing (double click)', () => {
    expect(sendTransition(intern, p('sent_back'), NO_ROLE)?.next).toBe('with_manager');
    expect(sendTransition(intern, p('with_manager'), NO_ROLE)).toBeNull();
  });
  it('send back and decline need words', () => {
    expect(code(() => decideTransition(mgr, p('with_manager'), 'send_back', ''))).toBe(400);
    expect(decideTransition(mgr, p('with_manager'), 'send_back', 'Name the data it reads')?.next).toBe('sent_back');
    expect(decideTransition(ali, p('with_ali'), 'decline', 'Not this quarter')?.next).toBe('declined');
  });
  it('a manager of another domain is refused 403; an intern cannot decide', () => {
    expect(code(() => decideTransition(otherMgr, p('with_manager'), 'approve', ''))).toBe(403);
    expect(code(() => decideTransition(intern, p('with_manager'), 'approve', ''))).toBe(403);
  });
  it('a manager cannot decide their own proposal; nor give the final approval', () => {
    expect(code(() => decideTransition(mgr, p('with_manager', 'marketing', 'sohail@colaberry.com'), 'approve', ''))).toBe(403);
    expect(decideTransition(mgr, p('with_ali'), 'approve', '')).toBeNull(); // not theirs any more: no change, no error
    expect(code(() => decideTransition(otherMgr, p('with_ali'), 'approve', ''))).toBe(403);
  });
  it('Ali acts at the manager step as himself, and it still needs his final approval', () => {
    expect(decideTransition(ali, p('with_manager'), 'approve', '')).toEqual({ next: 'with_ali', stage: 'manager' });
  });
  it('View as is read only (AB1.1): every write from it is refused 403 ViewAsIsReadOnly', () => {
    const viewing = { ...ali, viewingAs: 'marketing' };
    const cls = (fn: () => unknown) => { try { fn(); } catch (e) { return `${(e as ProposalRefused).status} ${(e as ProposalRefused).errorClass}`; } return 'allowed'; };
    expect(cls(() => decideTransition(viewing, p('with_manager'), 'approve', ''))).toBe('403 ViewAsIsReadOnly');
    expect(cls(() => decideTransition(viewing, p('with_ali'), 'approve', ''))).toBe('403 ViewAsIsReadOnly');
    expect(cls(() => sendTransition(viewing, p('draft'), NO_ROLE))).toBe('403 ViewAsIsReadOnly');
    expect(cls(() => handoverTransition(viewing, p('approved'), 'confirm', '', true))).toBe('403 ViewAsIsReadOnly');
    expect(cls(() => pauseAllowed(viewing, p('approved'), true, 'reason here'))).toBe('403 ViewAsIsReadOnly');
  });
  it('deciding twice: the second finds it already moved and changes nothing', () => {
    expect(decideTransition(mgr, p('approved'), 'approve', '')).toBeNull();
    expect(decideTransition(ali, p('declined'), 'approve', '')).toBeNull();
  });
  it('a bad verdict is 400', () => {
    expect(code(() => decideTransition(mgr, p('with_manager'), 'maybe' as never, ''))).toBe(400);
  });
  it('path B: only the domain manager or Ali files a request', () => {
    expect(canRequestAsManager(mgr, 'marketing')).toBe(true);
    expect(canRequestAsManager(otherMgr, 'marketing')).toBe(false);
    expect(canRequestAsManager(ali, 'website')).toBe(true);
  });
  it('custom keys are stable slugs', () => {
    expect(customKey('marketing', 'Weekly Spend Check!')).toBe('marketing.custom.weekly_spend_check');
    expect(customKey('marketing', '!!!')).toBe('marketing.custom.capability');
  });
});

const CAT = [{ capability_id: 'marketing.funnel', name: 'Funnel analysis', business_outcome: 'Know which step leaks.' }];
const md = (json: string) => `# Three tasks\n\nprose\n\n\`\`\`capabilities\n${json}\n\`\`\`\n`;
describe('research fills the list (AB1.5)', () => {
  it('reads catalog picks and new ones', () => {
    const r = parseResearchCapabilities(md('[{"capability_id":"marketing.funnel","why":"Manager #1"},{"title":"Spend check","summary":"Flag campaigns that spend more for fewer leads"}]'), 'marketing', CAT);
    expect(r.ok && r.items.map((i) => i.capabilityKey)).toEqual(['marketing.funnel', 'marketing.custom.spend_check']);
    expect(r.ok && r.items[0].summary).toContain('Manager #1');
  });
  it('no block, two blocks, bad JSON, an unknown id, a duplicate: nothing is added', () => {
    expect(parseResearchCapabilities('# nothing', 'marketing', CAT).ok).toBe(false);
    expect(parseResearchCapabilities(md('[]') + md('[]'), 'marketing', CAT).ok).toBe(false);
    expect(parseResearchCapabilities(md('[{'), 'marketing', CAT).ok).toBe(false);
    const unknown = parseResearchCapabilities(md('[{"capability_id":"sales.x"}]'), 'marketing', CAT);
    expect(unknown.ok).toBe(false);
    expect(!unknown.ok && unknown.problems[0]).toContain('not in the marketing capability list');
    expect(parseResearchCapabilities(md('[{"capability_id":"marketing.funnel"},{"capability_id":"marketing.funnel"}]'), 'marketing', CAT).ok).toBe(false);
  });
  it('more than five entries is refused', () => {
    const six = JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ title: `Task ${i}`, summary: 'A summary long enough' })));
    expect(parseResearchCapabilities(md(six), 'marketing', CAT).ok).toBe(false);
  });
});

const good = { items: QUESTIONS.map((q, i) => ({ key: q.key, score: i % 3, reason: `reason ${i}` })) };
describe('the 7-question score (AB1.3)', () => {
  it('normalizes in question order and totals out of 14', () => {
    const s = normalizeScore({ items: [...good.items].reverse() }, 'm', new Date('2026-12-08T00:00:00Z'));
    expect(s.items.map((i) => i.key)).toEqual(QUESTIONS.map((q) => q.key));
    expect(s.total).toBe(good.items.reduce((a, b) => a + b.score, 0));
    expect(s.max).toBe(14);
  });
  it('rejects 6 items, a score of 3, a repeated key', () => {
    expect(() => normalizeScore({ items: good.items.slice(0, 6) }, 'm')).toThrow();
    expect(() => normalizeScore({ items: good.items.map((x, i) => (i ? x : { ...x, score: 3 })) }, 'm')).toThrow();
    expect(() => normalizeScore({ items: good.items.map((x, i) => (i === 6 ? { ...x, key: 'outcome' } : x)) }, 'm')).toThrow();
  });
  it('override keeps the AI score and records who changed what', () => {
    const base = normalizeScore(good, 'm');
    const o = applyOverride(base, { items: [{ key: 'rungs', score: 2 }] }, 'sohail@colaberry.com');
    expect(o.items.find((i) => i.key === 'rungs')?.score).toBe(2);
    expect(o.by).toBe('sohail@colaberry.com');
    expect(base.items.find((i) => i.key === 'rungs')?.score).toBe(good.items[4].score);
  });
  it('retries once on malformed output, then succeeds', async () => {
    const chat = jest.fn().mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce(good);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(scoreProposal({ domainKey: 'marketing', title: 't', summary: 's' }, chat)).resolves.toMatchObject({ max: 14 });
    expect(chat).toHaveBeenCalledTimes(2);
  });
  it('two failures (timeout, error) give ScoreUnavailable', async () => {
    const chat = jest.fn((_m: unknown, signal: AbortSignal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(scoreProposal({ domainKey: 'marketing', title: 't', summary: 's' }, chat as never, 10)).rejects.toBeInstanceOf(ScoreUnavailable);
    expect(chat).toHaveBeenCalledTimes(2);
  });
});

describe('the manager AI draft (AB1.4)', () => {
  const d = { title: 'Spend check', outcome: 'Catch waste', users: 'Marketing', tools_data: 'Ads data', must_not: 'Change budgets', proof: 'Flag list matches', rungs: 'R1 to R3', approver: 'Marketing manager', switch_off: 'Two wrong flags' };
  it('accepts a full draft and writes a labelled summary', async () => {
    const out = await draftCapability('marketing', 'flag campaigns', jest.fn().mockResolvedValue(d));
    expect(draftSummary(out)).toContain('Must NOT do: Change budgets');
  });
  it('a draft missing fields fails twice -> unavailable', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(draftCapability('marketing', 'flag campaigns', jest.fn().mockResolvedValue({ title: 'x' }))).rejects.toBeInstanceOf(ScoreUnavailable);
  });
});
