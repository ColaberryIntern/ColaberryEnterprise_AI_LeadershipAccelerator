// AO9.2 the Ask AURA workspace from audit rows: the last run as a trail, the ten-step investigation from what the run
// actually read, what was done today, and a request library whose every entry is a declared action.
import { ACTIONS } from '../../agentManifest';
import { assembleWorkspace, doneToday, investigation, lastRun, library, trail, type LogLike } from '../workspace';

const row = (at: string, over: Partial<LogLike> = {}): LogLike => ({ created_at: at, actor_kind: 'agent', on_behalf_of: 'taiwo@example.test', mode: 'guide', intent_type: 'invoke',
  screen: 'students', action: 'students.search', outcome: 'done', reason: null, sources_read: [], ...over });
const NOW = new Date('2026-11-30T15:00:00Z'); // 09:00 Central

describe('AO9.2 the last run and its trail', () => {
  it('the run is the newest rows back to the first gap over 30 minutes, oldest first; people rows never count', () => {
    const rows = [
      row('2026-11-30T13:00:00Z', { action: 'today.explainItem' }), // an earlier run (gap of 50 min after it)
      row('2026-11-30T13:50:00Z', { intent_type: 'navigate', action: 'payments.open', screen: 'today', mode: 'guide' }),
      row('2026-11-30T13:55:00Z', { action: 'student360.summarize', sources_read: [{ system: 'app_colaberry', ref: 'e1' }, { system: 'paysimple', ref: '9' }] }),
      row('2026-11-30T13:56:00Z', { actor_kind: 'person', action: 'approvals.open' }),
      row('2026-11-30T14:00:00Z', { action: 'support.draftReply', outcome: 'sent_to_approval' }),
    ];
    const run = lastRun(rows);
    expect(run.map((r) => r.created_at)).toEqual(['2026-11-30T13:50:00Z', '2026-11-30T13:55:00Z', '2026-11-30T14:00:00Z']);
    expect(trail(run).map((t) => [t.n, t.label, t.outcome, t.records])).toEqual([[1, 'Open Payments', 'done', 0], [2, ACTIONS.get('student360.summarize')!.label, 'done', 2], [3, 'Draft a reply', 'sent_to_approval', 0]]);
  });
  it('no agent rows: an empty run, no trail', () => {
    expect(lastRun([row('2026-11-30T13:00:00Z', { actor_kind: 'person' })])).toEqual([]);
    expect(assembleWorkspace([], NOW)).toMatchObject({ trail: [], run_started: null, today: [] });
  });
});

describe('AO9.2 the ten steps come only from what the run read', () => {
  it('a step is checked only when a completed read touched one of its systems; reconcile needs two; deliver needs an answer', () => {
    const steps = investigation([
      row('a', { sources_read: [{ system: 'app_colaberry', ref: 'e1' }, { system: 'paysimple', ref: '9' }] }),
      row('b', { outcome: 'refused', sources_read: [{ system: 'tfc', ref: 'x' }] }), // refused reads do not count
      row('c', { intent_type: 'navigate', sources_read: [{ system: 'zendesk', ref: 'z' }] }), // a navigate reads nothing
    ]);
    expect(steps).toHaveLength(10);
    expect(steps.filter((s) => s.state === 'checked').map((s) => s.label)).toEqual(['Match identity', 'Academics', 'Direct payments', 'Reconcile', 'Deliver']);
    expect(steps.find((s) => s.label === 'Contract')).toMatchObject({ state: 'not_checked', note: 'Not read in this run (tfc)' });
    expect(steps.find((s) => s.label === 'Reconcile')?.systems).toEqual(['app_colaberry', 'paysimple']);
  });
  it('made-up sources (sample, today) never count toward Reconcile, and the note claims only what was read', () => {
    const fake = investigation([row('a', { sources_read: [{ system: 'sample', ref: 's' }, { system: 'today', ref: 't' }, { system: 'paysimple', ref: '9' }] })]);
    expect(fake.find((s) => s.n === 9)).toMatchObject({ state: 'not_checked', systems: [] });
    const two = investigation([row('a', { sources_read: [{ system: 'app_colaberry', ref: 'e1' }, { system: 'paysimple', ref: '9' }] })]);
    expect(two.find((s) => s.n === 9)?.note).toBe('Records from 2 systems were read');
  });
  it('one system: no reconcile; nothing read: nothing checked', () => {
    expect(investigation([row('a', { sources_read: [{ system: 'paysimple', ref: '9' }] })]).find((s) => s.n === 9)?.state).toBe('not_checked');
    expect(investigation([]).every((s) => s.state === 'not_checked')).toBe(true);
  });
});

describe('AO9.2 done today and the library', () => {
  it('today counts what landed (done or waiting) per action, in Central days', () => {
    const d = doneToday([
      row('2026-11-30T05:59:00Z'), // 23:59 Central on Nov 29: not today
      row('2026-11-30T06:01:00Z'), row('2026-11-30T13:00:00Z'),
      row('2026-11-30T13:05:00Z', { action: 'support.draftReply', outcome: 'sent_to_approval' }),
      row('2026-11-30T13:06:00Z', { outcome: 'refused' }),
    ], '2026-11-30');
    expect(d.map((x) => [x.action, x.n, x.first_at])).toEqual([['students.search', 2, '2026-11-30T06:01:00.000Z'], ['support.draftReply', 1, '2026-11-30T13:05:00.000Z']]);
  });
  it('every library request is a declared action, with its level and whether it is available', () => {
    for (const a of library()) for (const r of a.requests) expect({ action: r.action, declared: ACTIONS.has(r.action) }).toEqual({ action: r.action, declared: true });
    expect(library().map((a) => a.area)).toEqual(['Admissions', 'Academic', 'Financial', 'Communications', 'Compliance', 'Reporting']);
    expect(assembleWorkspace([], NOW).levels.map((l) => l.level)).toEqual([1, 2, 3, 4, 5]);
  });
});
