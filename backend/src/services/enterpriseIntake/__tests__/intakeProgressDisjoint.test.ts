/**
 * EI4b disjointness (CC-20261205-sch1): IntakeProgressPoster never repeats what anyone else already posts on an intake's
 * Basecamp list. One fixture intake runs, for real, with every Basecamp write captured:
 *   - all five action notes (enterpriseIntakeActions: options email sent, proposal drafted, proposal sent, signed, lost),
 *     each of which also ticks its checklist step (enterpriseIntakeStepClose.closeStep: its two PDFs, then the close);
 *   - syncListStage (a list RENAME through bcPut, never a comment);
 *   - the poster, with every one of its sources firing (opened, Brief opened, working, needs, stopped, Command Center
 *     ready, a fold and the day's digest).
 * Then: no comment is shared, no claim key space overlaps, and the poster's whole output never names any family the
 * others own (options, proposal, signed, lost, stage, files, emails, calls, meetings, research, write-up). The 5-minute
 * sweep's posts are those same families (write-up, files, research, emails, calls, meetings): the vocabulary check covers
 * them, and the poster has no source that reads any of them (its only inputs are tab activity and the build's state).
 */
const mockEnv: Record<string, unknown> = { enterpriseIntakeBcProjectId: '49670056', frontendUrl: 'https://e.test' };
const writes: Array<{ verb: 'post' | 'put'; path: string; body: any }> = [];
const mockFindByPk = jest.fn();
const mockListTodos = jest.fn();

jest.mock('../../../config/env', () => ({ env: mockEnv }));
jest.mock('../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: { findByPk: (...a: any[]) => mockFindByPk(...a), findOne: (...a: any[]) => mockFindByPk(...a), update: jest.fn(async () => [1]), findAll: jest.fn(async () => []) },
}));
jest.mock('../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: jest.fn(async () => ({ items: [{ dimension: 'systems', value: 'McLeod' }] })) } }));
const mockProposal = ['Where you are today', 'Four dispatchers re-key about 300 orders a day from customer emails into McLeod, about 20 hours a week.', '',
  'What the pilot does', 'An agent reads each order email, fills the order in McLeod, and flags the ones it is unsure about for a dispatcher.', '',
  'Investment', '[Ali to add the investment]', '', 'Next step', 'A 30 minute call.'].join('\n');
jest.mock('../../runtime/runtimeAi', () => ({ chatJson: jest.fn(async () => ({ parsed: { subject: 'Your pilot proposal', body: mockProposal } })) }));
jest.mock('../../ops/basecampClient', () => ({
  bcPost: jest.fn(async (path: string, body: any) => { writes.push({ verb: 'post', path, body }); return { id: 900 + writes.length, app_url: 'https://3.basecamp.com/3945211/projects/900' }; }),
  bcPut: jest.fn(async (path: string, body: any) => { writes.push({ verb: 'put', path, body }); return {}; }),
  bcGetAll: jest.fn(async () => []),
  bcGet: jest.fn(async () => ({})),
}));
jest.mock('../../ops/basecampTickets', () => ({ attachPdfs: jest.fn(async () => ({ attached: ['a', 'b'], skipped: [] })), closeTicket: jest.fn(async () => ({ ok: true, already: false })), createTicket: jest.fn() }));
jest.mock('../../ops/ticketPdf', () => ({ renderTicketPdf: jest.fn(async () => Buffer.from('%PDF')) }));
jest.mock('../enterpriseIntakeChecklist', () => ({ ...jest.requireActual('../enterpriseIntakeChecklist'), listTodos: (...a: any[]) => mockListTodos(...a) }));
jest.mock('../../email/sendReplyAsAli', () => {
  class StyleViolationError extends Error {}
  return { sendFirstContactAsAli: jest.fn(async () => ({ outcome: 'sent', idempotencyKey: 'k', messageId: 'm' })), StyleViolationError };
});
jest.mock('../enterpriseIntakeService', () => ({ writtenBrief: () => 'Company: Acme' }));
// tickStep is the real closeStep (the step-close path every action takes), not a stub.
jest.mock('../enterpriseIntakeBasecamp', () => {
  const actual = jest.requireActual('../enterpriseIntakeBasecamp');
  return {
    ...actual, intakeBasecampEnabled: () => true,
    tickStep: (project: string, listId: string, key: string) => jest.requireActual('../enterpriseIntakeStepClose').closeStep(project, listId, key),
  };
});

/* eslint-disable import/first */
import { CHECKLIST, checklistTitle } from '../enterpriseIntakeChecklist';
import { draftProposal, markLost, markSigned, sendOptionsEmail, sendProposal } from '../enterpriseIntakeActions';
import { syncListStage, stageOf } from '../enterpriseIntakeSync';
import { runIntakeProgress, intakeMarker, CAP_PER_HOUR, type IntakeProgressDeps, type IntakeCursor } from '../intakeProgressPoster';
import type { TabActivityRow } from '../intakeTabActivity';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
function row(over: Record<string, unknown> = {}) {
  const r: any = {
    id: ID, email: 'dana@acme.test', full_name: 'Dana Reyes', role: 'COO', company: 'Acme Logistics',
    understanding_id: 'u-1', interviewed_at: new Date('2026-12-01'), researched_at: new Date('2026-12-02'),
    pilot_options: [{ title: 'Order intake agent', service: 'Build', what_it_does: 'x', success_measure: 'y' }],
    research: { summary: 's' }, options_email_sent_at: null, proposal_drafted_at: null, proposal_sent_at: null,
    proposal_subject: 'Your pilot proposal', proposal_body: null,
    signed_at: null, lost_at: null, bc_project_id: null, bc_todolist_id: '9001', bc_list_stage: 'Interviewed', ...over,
  };
  r.update = jest.fn(async (p: any) => Object.assign(r, p));
  r.reload = jest.fn(async () => r);
  return r;
}

/** The poster on an in-memory world where every source fires once, then a fold and a digest. */
async function posterComments(): Promise<{ comments: string[]; keys: string[] }> {
  let now = Date.parse('2026-12-09T16:00:00Z');
  const claims = new Map<string, number>();
  const rows: TabActivityRow[] = [];
  let cursor: IntakeCursor | null = null;
  const comments: string[] = [];
  let cc: string | null = null;
  const deps: IntakeProgressDeps = {
    enabled: () => true,
    intakes: async () => [{ id: ID, bucket: '49670056', listId: '9001', understandingId: 'u-1' }],
    cursor: async () => cursor, saveCursor: async (_i, c) => { cursor = c; },
    activity: async (_i, since) => rows.filter((r) => since === null || r.at_minute >= since),
    ccReady: async () => cc,
    handledKeys: async () => new Set(claims.keys()),
    recentPosts: async (_i, since) => [...claims.entries()].filter(([k, at]) => !k.startsWith('f:') && at > Date.parse(since)).length,
    claim: async (_i, k) => { if (claims.has(k)) return false; claims.set(k, now); return true; },
    release: async (_i, k) => { claims.delete(k); },
    post: async (_i, html) => { comments.push(html); },
    findMarker: async (_i, m) => comments.some((c) => c.includes(m)),
    identity: async () => 'match', now: () => new Date(now), log: () => undefined,
  };
  const add = (kind: TabActivityRow['kind'], state: TabActivityRow['state'] = '', ask: string | null = null) => {
    rows.push({ intake_id: ID, kind, state, ask, at_minute: new Date(Math.floor(now / 60_000) * 60_000).toISOString() }); now += 60_000;
  };
  await runIntakeProgress(deps); // baseline
  add('tab_opened'); add('brief_opened'); add('tab_state', 'working'); add('tab_state', 'needs', 'Which pilot should we lead with?');
  await runIntakeProgress(deps); // opened, Brief opened, needs (working is never posted)
  now += 61 * 60_000;
  add('tab_state', 'stopped', 'Drafted the pilot plan'); cc = 'proj-7';
  await runIntakeProgress(deps); // stopped, Command Center ready
  now += 61 * 60_000;
  for (let k = 0; k < CAP_PER_HOUR + 2; k++) add('tab_state', k % 2 ? 'stopped' : 'needs', 'Next step');
  await runIntakeProgress(deps); // the cap: 4 posted, 2 wait
  now += 61 * 60_000; await runIntakeProgress(deps); // the fold
  now = Date.parse('2026-12-09T23:10:00Z'); await runIntakeProgress(deps); // the digest
  return { comments, keys: [...claims.keys()] };
}

describe('IntakeProgressPoster is disjoint from the sweep, the action notes, step close and syncListStage', () => {
  beforeEach(() => {
    writes.length = 0;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockListTodos.mockImplementation(async () => CHECKLIST.map((s, n) => ({ id: 300 + n, content: checklistTitle(s), completed: false, comments_count: 0 })));
  });

  it('shares no comment, no key space and no family', async () => {
    // 1. The five action notes, for real, on one intake (each ticks its step through the real closeStep).
    const r = row();
    mockFindByPk.mockImplementation(async () => r);
    await sendOptionsEmail(ID, 'Two pilot options for Acme', 'Here are two options for your team.\n\nAli');
    await draftProposal(ID);
    r.proposal_body = mockProposal.replace('[Ali to add the investment]', 'A fixed fee agreed on the call.');
    await sendProposal(ID, 'Your pilot proposal', r.proposal_body);
    await markSigned(ID);
    const lostRow = row({ id: ID });
    mockFindByPk.mockImplementation(async () => lostRow);
    await markLost(ID, 'Went with another vendor');
    // 2. syncListStage on its own: a rename, never a comment.
    const before = writes.length;
    const staged = row({ bc_list_stage: 'Form' });
    await syncListStage(staged);
    const renames = writes.slice(before);
    expect(renames.map((w) => w.verb)).toEqual(['put']);
    expect(renames[0].path).toBe('/buckets/49670056/todolists/9001.json');
    expect(staged.bc_list_stage).toBe(stageOf(staged));

    const others = writes.filter((w) => w.verb === 'post' && /\/comments\.json$/.test(w.path)).map((w) => String(w.body.content));
    // The fixture really exercised the others: one note per action at least.
    expect(others.length).toBeGreaterThanOrEqual(5);
    for (const want of [/options/i, /proposal/i, /signed/i, /lost/i]) expect(others.some((c) => want.test(c))).toBe(true);

    // 3. The poster with every source.
    const { comments: mine, keys } = await posterComments();
    // Every kind the poster has, each at least once: opened, Brief, needs, stopped, Command Center, a fold, a digest.
    for (const kind of ['🖥️ Ali opened', '📋 Brief opened', '⏳ The work tab is waiting', '✅ The work tab finished', '🧭 The Command Center', '➕ 2 more updates', '🗓️ Today in the work tab'])
      expect(mine.filter((c) => c.startsWith(kind)).length).toBeGreaterThan(0);

    // No comment in common, and no marker of the poster's in theirs.
    for (const c of mine) expect(others).not.toContain(c);
    for (const c of others) expect(c).not.toContain('[intake-prog:');
    // The poster's claim keys are only its own key spaces (Post Brief is brief:, the others claim nothing here).
    for (const k of keys) expect(k).toMatch(/^(tab|cc_ready|fold|digest|f):/);
    // Every poster comment is one of its own kinds, and none names a family someone else owns.
    const OWN = /^(🖥️ Ali opened the work tab|📋 Brief opened|⏳ The work tab is waiting on Ali|✅ The work tab finished a step|🧭 The Command Center is ready|➕ \d+ more updates? from the work tab|🗓️ Today in the work tab)/;
    const THEIRS = /option|proposal|signed|\blost\b|stage|\bfiles?\b|e-?mails?|\bcalls?\b|meeting|research|write-?up|transcript|interview/i;
    for (const c of mine) {
      expect(c).toMatch(OWN);
      expect(c.replace(/<br><em>ref .*$/, '')).not.toMatch(THEIRS);
    }
    expect(mine.some((c) => c.includes(intakeMarker('cc_ready:proj-7')))).toBe(true);
  });
});
