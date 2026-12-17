import { getPollCorrectResponders, getLiveState, setBroadcast, isOrderedBroadcast, broadcastConflictClause, BroadcastState, BroadcastQuestion } from '../sessionLiveStateService';
import { sequelize } from '../../config/database';

// Hermetic: no real DB. `sequelize.query` is mocked and dispatches on a
// distinguishing substring of the SQL text — the same shape as every other
// sequelize.query-based service test in this repo (see orgService.test.ts).
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
// No Open House guests in these tests — the guest store has its own suite.
jest.mock('../sessionGuestStore', () => ({
  addTallies: (a: number[], b: number[]) => a.map((n, i) => (n || 0) + (b[i] || 0)),
  countGuests: async () => 0,
  getGuestCorrectNames: async () => [],
  getGuestTally: async () => [],
  getGuestPulseCounts: async () => ({}),
  getGuestQuestions: async () => [],
  countParticipatingGuests: async () => 0,
}));

// Keep the REAL `formatDisplayName` (needed to prove the "Ali Muwwakkil" ->
// "Ali M." redaction actually happens, not just that an import exists) while
// stubbing out the DB-backed presence-ticker call, which these tests don't
// exercise.
jest.mock('../sessionPresenceService', () => {
  const actual = jest.requireActual('../sessionPresenceService');
  return { ...actual, getRecentPresenceEvents: jest.fn().mockResolvedValue([]) };
});

const mockQuery = sequelize.query as jest.Mock;

/** Dispatches each call to `sequelize.query` based on a distinguishing
 * substring of its SQL, matching `getLiveState`'s real call sequence
 * (pulse counts, present count, participated count, chat messages,
 * broadcast get, poll tally, correct responders). Any un-matched query
 * returns an empty result set rather than throwing, so tests only need to
 * override what they actually care about. */
function mockLiveStateQueries(overrides: {
  broadcast?: BroadcastState | null;
  tally?: { choice: number; n: string }[];
  correctResponders?: { full_name: string }[];
} = {}) {
  mockQuery.mockImplementation((sql: string) => {
    if (sql.includes('FROM session_pulse WHERE session_id') && sql.includes('GROUP BY state')) return Promise.resolve([]);
    if (sql.includes('FROM attendance_records')) return Promise.resolve([{ n: '0' }]);
    if (sql.includes('UNION SELECT enrollment_id FROM session_poll_responses')) return Promise.resolve([{ n: '0' }]);
    if (sql.includes('FROM session_chat_messages') && sql.includes('ORDER BY created_at DESC')) return Promise.resolve([]);
    if (sql.includes('FROM session_broadcast WHERE session_id')) {
      if (!overrides.broadcast) return Promise.resolve([]);
      return Promise.resolve([{ state: JSON.stringify(overrides.broadcast), updated_at: '2026-08-01T00:00:00Z' }]);
    }
    if (sql.includes('FROM session_poll_responses') && sql.includes('GROUP BY choice')) {
      return Promise.resolve(overrides.tally || []);
    }
    if (sql.includes('JOIN enrollments e ON e.id = r.enrollment_id')) {
      return Promise.resolve(overrides.correctResponders || []);
    }
    return Promise.resolve([]);
  });
}

const baseQuestion: BroadcastQuestion = {
  key: 'poll-1', kind: 'trivia', q: 'A or B?', options: ['A', 'B'],
  answer: 1, revealed: false, theater: undefined,
};

const baseBroadcast = (question: BroadcastQuestion): BroadcastState => ({
  slide_index: 0, slide_id: 's1', title: 'Slide', segment_label: 'checkin',
  phase: 'question', question,
});

describe('getPollCorrectResponders', () => {
  beforeEach(() => mockQuery.mockReset());

  it('returns names redacted via formatDisplayName, not raw full_name', async () => {
    mockQuery.mockResolvedValueOnce([{ full_name: 'Ali Muwwakkil' }, { full_name: 'Zoe Bishop' }]);
    const names = await getPollCorrectResponders('sess-1', 'poll-1', 1);
    expect(names).toEqual(['Ali M.', 'Zoe B.']);
    // Never the raw full name — proves the redaction is actually applied.
    expect(names).not.toContain('Ali Muwwakkil');
  });

  it('scopes the query to the given session, poll key, and choice', async () => {
    mockQuery.mockResolvedValueOnce([]);
    await getPollCorrectResponders('sess-42', 'poll-key-x', 2);
    const [, opts] = mockQuery.mock.calls[0];
    expect(opts.replacements).toEqual({ sid: 'sess-42', key: 'poll-key-x', choice: 2 });
  });
});

describe('getLiveState — poll.correctResponders gating', () => {
  beforeEach(() => mockQuery.mockReset());

  it('is populated for a revealed theater question with a numeric answer', async () => {
    const question = { ...baseQuestion, revealed: true, theater: { state: 'revealed' as const } };
    mockLiveStateQueries({
      broadcast: baseBroadcast(question),
      tally: [{ choice: 1, n: '3' }],
      correctResponders: [{ full_name: 'Ali Muwwakkil' }],
    });
    const state = await getLiveState('sess-1');
    expect(state.poll?.correctResponders).toEqual(['Ali M.']);
  });

  it('is null when the question has not been revealed yet (voting/locked)', async () => {
    const question = { ...baseQuestion, revealed: false, theater: { state: 'locked' as const } };
    mockLiveStateQueries({ broadcast: baseBroadcast(question), tally: [{ choice: 1, n: '3' }] });
    const state = await getLiveState('sess-1');
    expect(state.poll?.correctResponders).toBeNull();
  });

  it('is null for a revealed NON-theater poll (no server-tracked reveal moment)', async () => {
    const question = { ...baseQuestion, revealed: true, theater: undefined };
    mockLiveStateQueries({ broadcast: baseBroadcast(question), tally: [{ choice: 1, n: '3' }] });
    const state = await getLiveState('sess-1');
    expect(state.poll?.correctResponders).toBeNull();
  });

  it('is null when revealed but the question has no numeric answer (a plain poll, not trivia)', async () => {
    const question = { ...baseQuestion, answer: null, revealed: true, theater: { state: 'revealed' as const } };
    mockLiveStateQueries({ broadcast: baseBroadcast(question), tally: [{ choice: 1, n: '3' }] });
    const state = await getLiveState('sess-1');
    expect(state.poll?.correctResponders).toBeNull();
  });

  it('poll stays entirely null when no question is on screen (regression)', async () => {
    mockLiveStateQueries({ broadcast: null });
    const state = await getLiveState('sess-1');
    expect(state.poll).toBeNull();
  });
});

// Session 16 (2026-09-14): two quick slide advances put two broadcast POSTs in
// flight; the earlier one landed last and the phone showed the previous
// slide's arrival notes until the diagram click re-broadcast. The upsert is
// now conditional on (deck_id, seq) when the deck sends them.
describe('setBroadcast ordering', () => {
  const base: BroadcastState = {
    slide_index: 20, slide_id: 'micro-build-204', title: 'One small unattended run',
    segment_label: 'micro-build', phase: 'status', question: null,
  };

  beforeEach(() => { mockQuery.mockReset(); mockQuery.mockResolvedValue([]); });

  it('recognises a stamped broadcast and rejects a half-stamped one', () => {
    expect(isOrderedBroadcast({ seq: 7, deck_id: 'dabc' })).toBe(true);
    expect(isOrderedBroadcast({ seq: 0, deck_id: 'dabc' })).toBe(true);
    expect(isOrderedBroadcast({ seq: 7 })).toBe(false);
    expect(isOrderedBroadcast({ deck_id: 'dabc' })).toBe(false);
    expect(isOrderedBroadcast({ seq: NaN, deck_id: 'dabc' })).toBe(false);
    expect(isOrderedBroadcast({ seq: 7, deck_id: '' })).toBe(false);
  });

  it('an unstamped deck keeps last-write-wins (no WHERE on the upsert)', async () => {
    expect(broadcastConflictClause({})).not.toMatch(/WHERE/);
    await setBroadcast('sess-1', base);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ON CONFLICT \(session_id\)/);
    expect(sql).not.toMatch(/WHERE/);
    expect(JSON.parse(opts.replacements.state)).toEqual(base);
  });

  it('a stamped deck only replaces a lower seq from the same tab, or any seq from another tab', async () => {
    const clause = broadcastConflictClause({ seq: 8, deck_id: 'dabc' });
    // Different tab (a reopened Present) always wins: seq restarts from 1 there.
    expect(clause).toMatch(/state->>'deck_id'\) IS DISTINCT FROM \(EXCLUDED\.state->>'deck_id'\)/);
    // Same tab: strictly higher seq only, so the late POST for slide 19 cannot
    // overwrite the stored slide 20.
    expect(clause).toMatch(/COALESCE\(\(session_broadcast\.state->>'seq'\)::bigint, -1\) < \(EXCLUDED\.state->>'seq'\)::bigint/);
    await setBroadcast('sess-1', { ...base, seq: 8, deck_id: 'dabc' });
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toContain(clause);
    expect(JSON.parse(opts.replacements.state)).toMatchObject({ seq: 8, deck_id: 'dabc', slide_index: 20 });
  });
});

describe('getLiveState — present counts each person once', () => {
  beforeEach(() => mockQuery.mockReset());

  it('reads one de-duplicated count across attendance and guest check-ins', async () => {
    mockLiveStateQueries();
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation((sql: string, opts: unknown) =>
      sql.includes('FROM attendance_records') ? Promise.resolve([{ n: '14' }]) : base(sql, opts));
    const state = await getLiveState('sess-1');
    expect(state.present).toBe(14);
    const presentSql = mockQuery.mock.calls.map((c) => String(c[0])).find((s) => s.includes('FROM attendance_records'))!;
    expect(presentSql).toMatch(/COUNT\(DISTINCT k\)/);
    expect(presentSql).toMatch(/FROM session_guests/);
    expect(presentSql).toMatch(/NOT awaiting_class/);
  });
});
