import {
  buildAliBrief, buildContractBrief, buildInternBrief, buildSharathBrief, timeLeftText, whoseTurnFrom, SHOW,
  type TabLite, type TurnInput,
} from '../govBriefs';
import { loadGovBriefModel, mapLimit, optionalApprovalReader, type BriefDeps } from '../govBriefsLoad';
import { renderGovBriefHtml } from '../govBriefHtml';
import type { GovContractLine } from '../boardGovService';
import type { GovBrief } from '../boardGovBrief';
import type { BoardIdentity } from '../boardIdentity';
import type { GovSectionOut } from '../../factory/govSharathSection';
import type { QueueVettedItem } from '../boardVettedBids';

/** GV3.1 (CC-20261205-sch1): the four Brief builders, whose turn, the loader's scope, and the server-side page. */
const NOW = Date.parse('2026-12-08T15:40:00Z'); // Dec 8, 9:40 AM CT
const DAY = 86400e3;
const line = (i: number, o: Partial<GovContractLine> = {}): GovContractLine => ({ key: `k${i}`, title: `Contract ${i}`, agency: 'City', stage: 'in_build',
  closeDate: null, daysLeft: 10 + i, buildPct: null, verified: null, total: null, interns: [{ name: 'Omolola' }], deliveryProjectId: `p${i}`, updatedAt: null, ...o });
const tab = (label: string, state: TabLite['state'], verified: boolean[] = [false], lockedReason: string | null = null): TabLite =>
  ({ label, state, lockedReason, steps: verified.map((v, i) => ({ storyId: `STORY-P${i + 1}`, title: `${label} step ${i + 1}`, verified: v })) });
const turn = (o: Partial<TurnInput> = {}): TurnInput => ({ stage: 'in_build', interns: ['Omolola'], deciding: false, approval: null, aliNeeds: 0, teamNeeds: 0,
  tabs: [tab('Orient', 'open'), tab('Draft', 'locked', [false], "Opens when Orient's steps verify."), tab('Package', 'locked', [false], 'x')], ...o });

describe('whose turn', () => {
  it('the approval chain (GV2.3) wins when present', () => {
    expect(whoseTurnFrom(turn({ approval: { who: 'sharath', what: 'Facts review' }, aliNeeds: 3 }))).toEqual({ turn: { who: 'sharath', label: 'Sharath', source: 'approvals' }, next: 'Facts review' });
  });
  it('derived: deciding / not assigned is Ali; Ali needs, then team needs (Sharath); then the first open tab (the intern)', () => {
    expect(whoseTurnFrom(turn({ deciding: true })).turn.who).toBe('ali');
    expect(whoseTurnFrom(turn({ stage: 'ready_to_assign' })).next).toBe('Assign the interns.');
    expect(whoseTurnFrom(turn({ aliNeeds: 2, teamNeeds: 4 }))).toMatchObject({ turn: { who: 'ali', source: 'needs' }, next: 'Answer 2 decisions on the contract.' });
    expect(whoseTurnFrom(turn({ teamNeeds: 1 }))).toMatchObject({ turn: { who: 'sharath' }, next: 'Answer 1 open need.' });
    expect(whoseTurnFrom(turn())).toEqual({ turn: { who: 'intern', label: 'Omolola', source: 'work_tabs' }, next: 'Orient tab: Orient step 1.' });
  });
  it('all three tabs done: Sharath facts review then gold; missing steps: Ali rebuilds; nothing readable: unknown', () => {
    expect(whoseTurnFrom(turn({ tabs: [tab('Orient', 'done', [true]), tab('Draft', 'done', [true]), tab('Package', 'done', [true])] })).turn.who).toBe('sharath');
    expect(whoseTurnFrom(turn({ tabs: [tab('Orient', 'locked', [false], "This contract's P1 step is not on file yet.")] })).turn.who).toBe('ali');
    expect(whoseTurnFrom(turn({ tabs: null, aliNeeds: null, teamNeeds: null })).turn.who).toBe('unknown');
    expect(whoseTurnFrom(turn({ stage: 'passed' })).turn.who).toBe('nobody');
  });
  it('time left reads as a person would say it', () => {
    expect([timeLeftText(null), timeLeftText(-1), timeLeftText(-3), timeLeftText(0), timeLeftText(1), timeLeftText(9)])
      .toEqual(['No due date', '1 day past due', '3 days past due', 'Due today', '1 day left', '9 days left']);
  });
});

describe('intern brief', () => {
  it('empty: no contracts, nothing next', () => {
    const b = buildInternBrief('Omolola', [], NOW);
    expect(b).toMatchObject({ kind: 'intern', counts: { contracts: 0, yourTurn: 0, priority: 0 }, nextThing: null, contracts: [], generatedAtCt: 'Dec 8, 9:40 AM CT' });
  });
  it('typical: soonest first, whose turn and the next thing per contract', () => {
    const b = buildInternBrief('Omolola', [
      { line: line(1, { daysLeft: 20 }), openNeeds: 2, turn: turn({ teamNeeds: 2 }) },
      { line: line(2, { daysLeft: 3 }), openNeeds: 0, turn: turn() },
    ], NOW);
    expect(b.contracts.map((c) => c.title)).toEqual(['Contract 2', 'Contract 1']);
    expect(b.contracts[0]).toMatchObject({ priority: true, timeLeft: '3 days left', whoseTurn: { who: 'intern' }, next: 'Orient tab: Orient step 1.' });
    expect(b.contracts[1]).toMatchObject({ openNeeds: 2, whoseTurn: { who: 'sharath' } });
    expect(b.nextThing).toBe('Contract 2: Orient tab: Orient step 1.');
    expect(b.counts).toEqual({ contracts: 2, yourTurn: 1, priority: 1 });
  });
  it('many: 40 contracts all listed (an intern sees every one of their own)', () => {
    const b = buildInternBrief('O', Array.from({ length: 40 }, (_, i) => ({ line: line(i), openNeeds: null, turn: turn() })), NOW);
    expect(b.contracts).toHaveLength(40); expect(b.counts.contracts).toBe(40);
  });
});

const section = (o: Partial<GovSectionOut> = {}): GovSectionOut => ({ generatedAt: '', generatedAtCt: '', week: { from: '2026-12-08', to: '2026-12-13' },
  needs: [], packages: [], filings: [], results: [], problems: [], unreadable: [], ...o });
const need = (i: number) => ({ projectId: 'p1', contract: 'Alpha', key: `k${i}`, ask: `Ask ${i}`, why: '', kind: 'fact', format: '', blocking: (i ? 'score' : 'fatal') as 'score' | 'fatal',
  options: [], recordFields: [], example: null, waitingSince: null, waitingSinceCt: 'Dec 2, 4:00 AM CT', daysWaiting: 6 });

describe('sharath brief', () => {
  it('empty: four empty lists, nothing next', () => {
    expect(buildSharathBrief(section(), NOW)).toMatchObject({ kind: 'sharath', counts: { needs: 0, packages: 0, filings: 0, results: 0 }, nextThing: null });
  });
  it('typical: a filing this week comes first; the oldest need otherwise', () => {
    const filing = { projectId: 'p1', contract: 'Alpha', agency: null, closeDate: '2026-12-10', closeDateCt: 'Dec 10', daysLeft: 2, status: 'preparing' };
    expect(buildSharathBrief(section({ needs: [need(0)], filings: [filing] }), NOW).nextThing).toBe('File "Alpha": 2 days left.');
    const b = buildSharathBrief(section({ needs: [need(0), need(1)] }), NOW);
    expect(b.nextThing).toBe('Answer the oldest need on "Alpha": Ask 0');
    expect(b.needs[0]).toEqual({ projectId: 'p1', contract: 'Alpha', ask: 'Ask 0', waitingSinceCt: 'Dec 2, 4:00 AM CT', daysWaiting: 6, fatal: true });
  });
  it('many: 100 needs are counted, SHOW drawn', () => {
    const b = buildSharathBrief(section({ needs: Array.from({ length: 100 }, (_, i) => need(i)) }), NOW);
    expect(b.counts.needs).toBe(100); expect(b.needs).toHaveLength(SHOW);
  });
});

const bid = (i: number, o: Partial<QueueVettedItem> = {}): QueueVettedItem => ({ id: `b${i}`, title: `Bid ${i}`, agency: 'County', closeDate: null, daysLeft: 5 + i,
  priority: false, fitScore: null, estimatedValue: null, valueBasis: null, category: null, coveragePct: 80, reason: 'Strong fit', quote: null, openUrl: 'https://x', sourceUrl: null, ...o });

describe('ali brief', () => {
  it('empty: nothing waiting, an empty pipeline', () => {
    const b = buildAliBrief({ contracts: [], packages: [], bids: [] }, NOW);
    expect(b).toMatchObject({ kind: 'ali', counts: { decisions: 0, bids: 0, contracts: 0, stuck: 0 }, nextThing: null });
    expect(b.pipeline.map((p) => p.count)).toEqual([0, 0, 0]);
  });
  it('typical: bid-or-not, approvals and gold gates soonest first; recommended bids; pipeline; stuck over 3 days only', () => {
    const b = buildAliBrief({
      contracts: [
        { line: line(1, { daysLeft: 4, updatedAt: new Date(NOW - 5 * DAY).toISOString() }), deciding: true, aliNeeds: 0 },
        { line: line(2, { daysLeft: 9, updatedAt: new Date(NOW - 3 * DAY).toISOString() }), deciding: false, aliNeeds: 2 },
        { line: line(3, { stage: 'qualifying', daysLeft: null }), deciding: null, aliNeeds: null },
        { line: line(4, { stage: 'passed', updatedAt: new Date(NOW - 30 * DAY).toISOString() }), deciding: false, aliNeeds: 9 },
      ],
      packages: [{ projectId: 'p2', contract: 'Contract 2', agency: null, documents: 4, readySince: null, readySinceCt: null, closeDate: null, closeDateCt: null, daysLeft: 9 }],
      bids: [bid(2), bid(1, { coveragePct: null, reason: null })],
    }, NOW);
    expect(b.decisions.map((d) => [d.contract, d.kind])).toEqual([['Contract 1', 'bid_or_not'], ['Contract 2', 'approval'], ['Contract 2', 'gold_gate'], ['Contract 3', 'bid_or_not']]);
    expect(b.bids.map((x) => [x.title, x.band])).toEqual([['Bid 1', 'recommended'], ['Bid 2', 'recommended']]);
    expect(b.bids[1].reasons).toContain('Strong fit');
    expect(b.pipeline).toEqual([{ stage: 'qualifying', label: 'Qualifying', count: 1 }, { stage: 'ready_to_assign', label: 'Ready to assign', count: 0 }, { stage: 'in_build', label: 'In build', count: 2 }]);
    expect(b.stuck).toEqual([{ projectId: 'p1', contract: 'Contract 1', stageLabel: 'In build', daysStuck: 5, lastMoveCt: expect.stringMatching(/CT$/) }]);
    expect(b.nextThing).toMatch(/^Contract 1: Bid or not/);
  });
  it('many: 60 contracts and 30 bids are counted in full and drawn to SHOW', () => {
    const b = buildAliBrief({ contracts: Array.from({ length: 60 }, (_, i) => ({ line: line(i), deciding: true, aliNeeds: 1 })), packages: [],
      bids: Array.from({ length: 30 }, (_, i) => bid(i)) }, NOW);
    expect(b.counts).toMatchObject({ decisions: 120, bids: 30, contracts: 60 });
    expect(b.decisions).toHaveLength(SHOW); expect(b.bids).toHaveLength(SHOW);
  });
});

const brief = (o: Partial<GovBrief> = {}): GovBrief => ({ projectId: 'p1', title: 'Herriman ERP', agency: 'Herriman', stage: 'in_build', stageLabel: 'In build: the proposal is being written',
  closeDate: '2026-12-11', daysLeft: 3, priority: true, interns: ['Omolola'], waitingOn: 'Ali or Kes', nextSteps: ['Answer: staff count'],
  needs: [{ key: 'fact:staff', ask: 'staff count', kind: 'fact', blocking: 'score' }], readiness: { pct: 60, passing: 3, total: 5 }, stories: null, ticketUrl: null, ...o });

describe('contract brief', () => {
  it('typical: where, who it waits on (Ali, never "or Kes"), the next step first, time left; the bid decision is dropped', () => {
    const b = buildContractBrief(brief({ decision: { secret: 1 } as never, deciding: false, rubric: null }), turn({ aliNeeds: 1 }), NOW);
    expect(b).toMatchObject({ kind: 'contract', where: 'In build: the proposal is being written', waitsOn: { who: 'ali', label: 'Ali' }, timeLeft: '3 days left', openNeeds: 1 });
    expect(b.brief.waitingOn).toBe('Ali');
    expect(b.brief.nextSteps[0]).toBe('Answer 1 decision on the contract.');
    expect(JSON.stringify(b)).not.toMatch(/secret|"decision"|deciding|rubric/);
  });
  it('empty: no needs read, no tabs: unknown turn, open needs "?"', () => {
    const b = buildContractBrief(brief({ needs: null, nextSteps: [] }), turn({ tabs: null, aliNeeds: null, teamNeeds: null }), NOW);
    expect(b).toMatchObject({ openNeeds: null, waitsOn: { who: 'unknown' }, tabs: [] });
  });
  it('many: next steps stay at most 8', () => {
    const b = buildContractBrief(brief({ nextSteps: Array.from({ length: 20 }, (_, i) => `step ${i}`) }), turn(), NOW);
    expect(b.brief.nextSteps).toHaveLength(8);
  });
});

// ---------------------------------------------------------------- the loader's scope

const who = (o: Partial<BoardIdentity> = {}): BoardIdentity => ({ email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [],
  govMember: true, govProjects: ['p1', 'p2'], agentDomains: [], ...o });
function deps(o: Partial<BriefDeps> = {}): BriefDeps {
  return {
    contracts: async () => [line(1), line(2), line(3)], assigned: async (_e, ids) => ids.filter((i) => i === 'p1'),
    needs: async (_w, _p, all) => (all ? [{ kind: 'approval', key: 'gold:x' }, { kind: 'fact', key: 'f' }] : [{ kind: 'fact', key: 'f' }]),
    isAliNeed: (n) => n.kind === 'approval', tabs: async () => [tab('Orient', 'open')], decided: async (ids) => new Map(ids.map((i) => [i, { by: 'ali', at: '' }])),
    approval: null, section: async () => section(), goldPackages: async () => [], vetted: async () => [], contractBrief: async () => brief(), now: () => NOW, ...o,
  };
}

describe('loader', () => {
  let logSpy: jest.SpyInstance;
  beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => logSpy.mockRestore());

  it('the intern Brief holds ONLY the caller\'s assigned contracts (a member-but-not-assigned and a non-member contract are dropped)', async () => {
    const out = await loadGovBriefModel('intern', who(), null, deps());
    expect(out.status).toBe('ok');
    const m = (out as { model: { contracts: Array<{ projectId: string; openNeeds: number }> } }).model;
    expect(m.contracts.map((c) => c.projectId)).toEqual(['p1']);
    expect(m.contracts[0].openNeeds).toBe(1);
  });
  it('one contract whose needs fail still shows (logged, "?"), the page is built', async () => {
    const out = await loadGovBriefModel('intern', who(), null, deps({ needs: async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); } }));
    const m = (out as { model: { contracts: Array<{ openNeeds: number | null; whoseTurn: { who: string } }> } }).model;
    expect(m.contracts[0].openNeeds).toBeNull();
    expect(logSpy.mock.calls.some((c) => /gov_brief_source_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  });
  it('the approval reader (GV2.3), when present, decides whose turn', async () => {
    const out = await loadGovBriefModel('contract', who(), 'p1', deps({ approval: async () => ({ who: 'sharath', what: 'Facts review of the package' }) }));
    expect((out as { model: { waitsOn: { who: string; source: string } } }).model.waitsOn).toMatchObject({ who: 'sharath', source: 'approvals' });
  });
  it('contract not found: not_found; Sharath with no workspace: unavailable; Ali: built from every live contract', async () => {
    expect(await loadGovBriefModel('contract', who(), 'p9', deps({ contractBrief: async () => null }))).toEqual({ status: 'not_found' });
    expect(await loadGovBriefModel('sharath', who(), null, deps({ section: async () => null }))).toEqual({ status: 'unavailable' });
    const ali = await loadGovBriefModel('ali', who({ email: 'ali@colaberry.com' }), null, deps({ vetted: async () => { throw new Error('feed'); } }));
    expect((ali as { model: { counts: { contracts: number; bids: number; decisions: number } } }).model.counts).toEqual({ contracts: 3, bids: 0, decisions: 3, stuck: 0 });
  });
  it('the contract list failing propagates (the route answers 500)', async () => {
    await expect(loadGovBriefModel('intern', who(), null, deps({ contracts: async () => { throw new Error('down'); } }))).rejects.toThrow('down');
  });
  it('idempotent: the same data twice gives the same model', async () => {
    const a = await loadGovBriefModel('intern', who(), null, deps()), b = await loadGovBriefModel('intern', who(), null, deps());
    expect(a).toEqual(b);
  });
  it('mapLimit keeps order and never runs more than the limit at once', async () => {
    let live = 0, peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 2)); live--; return x * 2; });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]); expect(peak).toBeLessThanOrEqual(3);
    expect(await mapLimit([], 3, async (x) => x)).toEqual([]);
  });
  it('optional approval reader: absent module = null (derive); present = its function; a broken module is logged, still null', async () => {
    expect(await optionalApprovalReader(async () => { throw Object.assign(new Error("Cannot find module './govApprovals'"), { code: 'MODULE_NOT_FOUND' }); })).toBeNull();
    const fn = async () => null;
    expect(await optionalApprovalReader(async () => ({ whoseTurnFor: fn }))).toBe(fn);
    expect(await optionalApprovalReader(async () => ({}))).toBeNull();
    expect(await optionalApprovalReader(async () => { throw new SyntaxError('bad'); })).toBeNull();
    expect(logSpy.mock.calls.some((c) => /gov_brief_approvals_reader_failed.*SyntaxError/.test(String(c[0])))).toBe(true);
  });
});

describe('renderGovBriefHtml', () => {
  const EVIL = '<img src=x onerror="alert(1)">';
  it('one static page per kind: no script, every text escaped', () => {
    const models = [
      buildInternBrief(EVIL, [{ line: line(1, { title: EVIL }), openNeeds: 1, turn: turn() }], NOW),
      buildSharathBrief(section({ needs: [{ ...need(0), ask: EVIL }] }), NOW),
      buildAliBrief({ contracts: [{ line: line(1, { title: EVIL }), deciding: true, aliNeeds: 1 }], packages: [], bids: [bid(1, { title: EVIL })] }, NOW),
      buildContractBrief(brief({ title: EVIL }), turn(), NOW),
    ];
    for (const m of models) {
      const html = renderGovBriefHtml(m);
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).not.toMatch(/<script|<img/i);
      expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
      expect(html).toContain('Dec 8, 9:40 AM CT');
    }
  });
  it('empty briefs say so in words', () => {
    expect(renderGovBriefHtml(buildInternBrief('O', [], NOW))).toContain('No contracts are assigned to you right now.');
    expect(renderGovBriefHtml(buildAliBrief({ contracts: [], packages: [], bids: [] }, NOW))).toContain('Nothing is stuck.');
  });
});

describe('the GV2.3 approval reader is wired', () => {
  it('the default loader finds govApprovalsService.whoseTurnFor', async () => {
    expect(typeof (await optionalApprovalReader())).toBe('function');
  });
});
