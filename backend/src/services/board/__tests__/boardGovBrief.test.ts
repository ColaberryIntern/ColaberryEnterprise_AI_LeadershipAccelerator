import { buildGovBrief, isPriority, nextStepsFrom, storySummary, type BriefNeed, type BriefSources } from '../boardGovBrief';
import type { GovContractLine } from '../boardGovService';

/** CC-20261201-4x3a T006: the Brief for a gov contract, derived from what the platform already keeps (pure parts). */
const LINE: GovContractLine = { key: 'k', title: 'Herriman Work Orders', agency: 'Herriman City', stage: 'in_build', closeDate: '2026-12-06',
  daysLeft: 4, buildPct: 40, verified: 2, total: 5, interns: [{ name: 'Omolola' }], deliveryProjectId: 'p1', updatedAt: null };
const pricing = (n: { key: string }) => /pricing/.test(n.key);
const fact = (key: string): BriefNeed => ({ key, ask: `Answer ${key}`, kind: 'fact', blocking: 'score' });
const src = (o: Partial<BriefSources> = {}): BriefSources => ({ line: LINE, allNeeds: [], visibleNeeds: [], isPricing: pricing,
  readiness: { pct: 60, passing: 3, total: 5 }, stories: { total: 5, verified: 2, turn: 'Draft the technical approach' }, ticketUrl: null, ...o });

describe('priority', () => {
  it('starts 5 days before the due date (overdue included); no date is never priority', () => {
    expect([isPriority(6), isPriority(5), isPriority(0), isPriority(-2), isPriority(null)]).toEqual([false, true, true, true, false]);
  });
});

describe('waiting on and next steps, three fixtures', () => {
  it('an open approval: waiting on Ali or Kes; a member sees the approvals only as a count, never their text', () => {
    const all = [fact('fact:staff'), { key: 'gold:go_no_go', kind: 'approval', ask: 'Go / no-go' }, { key: 'fact:pricing:rate', kind: 'fact', ask: 'Rate' }];
    const b = buildGovBrief(src({ allNeeds: all, visibleNeeds: [fact('fact:staff')] }));
    expect(b.waitingOn).toBe('Ali or Kes');
    expect(b.nextSteps).toEqual(['Answer: Answer fact:staff', 'Waiting on Ali or Kes for 2 approvals', 'Build: Draft the technical approach']);
    expect(JSON.stringify(b)).not.toMatch(/Go \/ no-go|Rate|pricing/);
  });
  it('only team needs: waiting on the project team', () => {
    const b = buildGovBrief(src({ allNeeds: [fact('fact:staff')], visibleNeeds: [fact('fact:staff')] }));
    expect(b.waitingOn).toBe('the project team');
    expect(b.nextSteps[0]).toBe('Answer: Answer fact:staff');
    expect(b).toMatchObject({ priority: true, daysLeft: 4, stageLabel: 'In build: the proposal is being written', interns: ['Omolola'] });
  });
  it('everything built and passing: waiting on nobody, next step is final sign-off by Ali', () => {
    const b = buildGovBrief(src({ stories: { total: 5, verified: 5, turn: null }, readiness: { pct: 100, passing: 5, total: 5 } }));
    expect(b.waitingOn).toBe('nobody');
    expect(b.nextSteps).toEqual(['Submit the proposal to Ali for final sign-off']);
    expect(nextStepsFrom([], 0, { total: 5, verified: 5, turn: null }, { pct: 60, passing: 3, total: 5 }))
      .toEqual(['Bring every proposal document to passing, then submit to Ali for final sign-off']);
  });
});

describe('a failed source degrades to null, never a guess', () => {
  it('unread needs say Unknown and offer no sign-off step; other sections still show', () => {
    const b = buildGovBrief(src({ allNeeds: null, visibleNeeds: null, stories: { total: 2, verified: 2, turn: null } }));
    expect(b.waitingOn).toMatch(/^Unknown/);
    expect(b.needs).toBeNull();
    expect(b.nextSteps).toEqual([]);
    expect(b.readiness).toEqual({ pct: 60, passing: 3, total: 5 });
  });
  it('storySummary counts and names the turn; an unknown stage passes through as its own label', () => {
    expect(storySummary([{ title: 'a', verified: true, isTurn: false }, { title: 'b', verified: false, isTurn: true }])).toEqual({ total: 2, verified: 1, turn: 'b' });
    expect(buildGovBrief(src({ line: { ...LINE, stage: 'odd' as never } })).stageLabel).toBe('odd');
  });
});
