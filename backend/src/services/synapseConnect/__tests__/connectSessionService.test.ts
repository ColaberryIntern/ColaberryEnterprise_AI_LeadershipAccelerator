import { createSession, getSession, startOrResume, type SessionDeps } from '../connectSessionService';
import type { FieldSourceRow } from '../leadSourceStore';
import { DEFAULT_ID, REGISTRY, memoryStore } from './memoryLeadSourceStore';
import { memorySessionStore } from './memorySessionStore';
import { SIGNATURE_FIELD_SOURCE } from '../../../db/synapseConnectSeeds';

/** SC2.1: a card visit opens one session on the QR code's source, or resumes the visitor's own session. */
const CID = '0c0c0c0c-0000-4000-8000-000000000001';
const EVENT_ID = '00000000-0000-4000-8000-0000000e0e01';
const OFF_ID = '00000000-0000-4000-8000-0000000e0e02';
const FLYER_ID = '00000000-0000-4000-8000-0000000e0e03';

function deps(seedDefault = true) {
  const sources = memoryStore(seedDefault);
  const base = { slug: 'x', name: 'x', kind: 'event' as const, city: null, area: null, starts_on: null, ends_on: null, lead_source_id: REGISTRY, created_by: '11111111-1111-4111-8111-111111111111', created_at: new Date(5), brand_event_id: null } as unknown as FieldSourceRow;
  sources.rows.push({ ...base, id: EVENT_ID, slug: 'summit', code: 'sum777', is_default: false, is_active: true });
  sources.rows.push({ ...base, id: OFF_ID, slug: 'old-walk', code: 'old222', is_default: false, is_active: false, ends_on: '2026-12-20' });
  sources.rows.push({ ...base, id: FLYER_ID, slug: 'flyer', code: 'fly333', is_default: false, is_active: false });
  const sessions = memorySessionStore();
  const d: SessionDeps = { sessions, sources: { store: sources, now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'unused' } };
  return { d, sessions };
}

describe('startOrResume', () => {
  it("opens a session on the code's active source", async () => {
    const { d } = deps();
    const r = await startOrResume({ code: 'sum777', correlationId: CID, internal: false }, d);
    expect(r).toMatchObject({ resumed: false, matched: true });
    expect(r.session).toMatchObject({ field_lead_source_id: EVENT_ID, correlation_id: CID, visitor_id: null });
  });

  it.each([
    ['no code', undefined],
    ['an unknown code', 'zzz999'],
    ['a source past its end date', 'old222'],
    ['a malformed code', 'DROP TABLE;'],
    ['an empty code', ''],
  ])('attributes %s to the printed-card default', async (_label, code) => {
    const { d } = deps();
    const r = await startOrResume({ code, correlationId: CID, internal: false }, d);
    expect(r.session.field_lead_source_id).toBe(DEFAULT_ID);
    expect(r.matched).toBe(false);
  });

  it('a switched-off source with no end date (a flyer still on a board) keeps its own attribution', async () => {
    const { d } = deps();
    const r = await startOrResume({ code: 'fly333', correlationId: CID, internal: false }, d);
    expect(r).toMatchObject({ matched: true, session: { field_lead_source_id: FLYER_ID } });
  });

  it('SC8.4: a visit from the signature link (/ali?s=sig) is attributed to the seeded "Email signature" source', async () => {
    const { d } = deps();
    const SIG_ID = '00000000-0000-4000-8000-0000000051c0';
    // As seeded: active, standing, no created_by (synapseConnectSeeds.ts SIGNATURE_FIELD_SOURCE).
    (d.sources.store as unknown as { rows: FieldSourceRow[] }).rows.push({
      id: SIG_ID, ...SIGNATURE_FIELD_SOURCE, city: null, area: null, starts_on: null, ends_on: null, lead_source_id: REGISTRY,
      created_by: null, created_at: new Date(1), brand_event_id: null, is_default: false, is_active: true,
    } as unknown as FieldSourceRow);
    const r = await startOrResume({ code: SIGNATURE_FIELD_SOURCE.code, correlationId: CID, internal: false }, d);
    expect(r).toMatchObject({ matched: true });
    expect(r.session.field_lead_source_id).toBe(SIG_ID);
  });

  it('the printed-card code itself counts as matched', async () => {
    const { d } = deps();
    expect((await startOrResume({ code: 'card', correlationId: CID, internal: false }, d)).matched).toBe(true);
  });

  it('a returning visitor resumes the same session, keeps its first source, and only the visit count moves', async () => {
    const { d, sessions } = deps();
    const first = await startOrResume({ code: 'sum777', correlationId: CID, internal: false }, d);
    const again = await startOrResume({ code: 'card', sessionId: first.session.id, correlationId: 'other', internal: false }, d);
    expect(again).toMatchObject({ resumed: true });
    expect(again.session.id).toBe(first.session.id);
    expect(again.session.field_lead_source_id).toBe(EVENT_ID);
    expect(again.session).toMatchObject({ visit_count: 2, is_internal: false, correlation_id: CID });
    expect(sessions.inserts).toBe(1);
  });

  it('card performance: an admin-opened visit is internal from the start, and a resume never un-flags it', async () => {
    const { d } = deps();
    const mine = await startOrResume({ code: 'card', correlationId: CID, internal: true }, d);
    expect(mine.session).toMatchObject({ is_internal: true, visit_count: 1 });
    const later = await startOrResume({ sessionId: mine.session.id, correlationId: CID, internal: false }, d);
    expect(later.session).toMatchObject({ is_internal: true, visit_count: 2 });
  });

  it('card performance: an outside visit becomes internal once an admin opens it on that browser', async () => {
    const { d } = deps();
    const visit = await startOrResume({ code: 'card', correlationId: CID, internal: false }, d);
    expect(visit.session.is_internal).toBe(false);
    expect((await startOrResume({ sessionId: visit.session.id, correlationId: CID, internal: true }, d)).session.is_internal).toBe(true);
  });

  it('an unknown or malformed session id opens a new session', async () => {
    const { d, sessions } = deps();
    await startOrResume({ sessionId: '5e550000-0000-4000-8000-999999999999', correlationId: CID, internal: false }, d);
    await startOrResume({ sessionId: 'not-a-uuid', correlationId: CID, internal: false }, d);
    await startOrResume({ sessionId: "' OR 1=1 --", correlationId: CID, internal: false }, d);
    expect(sessions.inserts).toBe(3);
  });

  it('without the seeded default it fails loudly (NoDefaultSource), never inventing a source', async () => {
    const { d } = deps(false);
    await expect(startOrResume({ code: 'zzz999', correlationId: CID, internal: false }, d)).rejects.toMatchObject({ errorClass: 'NoDefaultSource' });
  });
});

describe('scanner detection at session creation', () => {
  let logs: jest.SpyInstance[] = [];
  beforeEach(() => { logs = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
  afterEach(() => logs.forEach((s) => s.mockRestore()));
  const lines = () => logs.flatMap((s) => s.mock.calls.map((c) => JSON.parse(String(c[0]))));

  /** A store whose clock the test moves, so the 10 second window is exact. */
  function timed() {
    let at = new Date('2026-12-30T15:00:00.000Z').getTime();
    const sources = deps().d.sources;
    const sessions = memorySessionStore(() => new Date(at));
    const d: SessionDeps = { sessions, sources };
    return { d, sessions, advance: (s: number) => { at += s * 1000; } };
  }
  const open = (d: SessionDeps, code: string, clientKey: string | null = 'key-1', userAgent: string | null = null) =>
    startOrResume({ code, correlationId: CID, internal: false, clientKey, userAgent }, d);

  it('a burst of two codes within 10s from one client marks both, and the second response says so', async () => {
    const { d, sessions, advance } = timed();
    const first = await open(d, 'sig');
    advance(1);
    const second = await open(d, 'sum777');
    expect(first.session.is_scanner).toBe(false);
    expect(second.session.is_scanner).toBe(true);
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([true, true]);
    expect(lines().filter((l) => l.event === 'synapse_connect_scanner_burst_marked')).toHaveLength(1);
  });

  it('a third code in the same burst marks only the new one (already-marked rows are not rewritten)', async () => {
    const { d, sessions, advance } = timed();
    await open(d, 'card'); advance(1); await open(d, 'sum777'); advance(1);
    const spy = jest.spyOn(sessions, 'markScannerBurst');
    await open(d, 'fly333');
    expect(await spy.mock.results[0].value).toEqual([sessions.rows[2].id]);
    expect(sessions.rows.every((r) => r.is_scanner)).toBe(true);
  });

  it('the same code twice is a person reloading: nothing is marked', async () => {
    const { d, sessions, advance } = timed();
    await open(d, 'sum777'); advance(1); await open(d, 'sum777');
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([false, false]);
  });

  it('two codes 11s apart are not a burst', async () => {
    const { d, sessions, advance } = timed();
    await open(d, 'card'); advance(11); await open(d, 'sum777');
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([false, false]);
  });

  it('two codes from different clients are not a burst', async () => {
    const { d, sessions } = timed();
    await open(d, 'card', 'key-1'); await open(d, 'sum777', 'key-2');
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([false, false]);
  });

  it('no client key: no burst lookup at all', async () => {
    const { d, sessions } = timed();
    await open(d, 'card', null); await open(d, 'sum777', null);
    expect(sessions.burstCalls).toBe(0);
    expect(sessions.rows.map((r) => [r.is_scanner, r.client_key])).toEqual([[false, null], [false, null]]);
  });

  it('a resumed session does nothing: no insert, no burst lookup, no flag', async () => {
    const { d, sessions, advance } = timed();
    const first = await open(d, 'card');
    advance(1);
    const again = await startOrResume({ code: 'sum777', sessionId: first.session.id, correlationId: CID, internal: false, clientKey: 'key-1', userAgent: 'curl/8' }, d);
    expect(again).toMatchObject({ resumed: true, session: { is_scanner: false } });
    expect([sessions.inserts, sessions.burstCalls]).toEqual([1, 1]);
  });

  it('a known bot User-Agent opens its session already marked; a browser does not', async () => {
    const { d, sessions } = timed();
    await open(d, 'card', 'key-1', 'Mozilla/5.0 (compatible; bingbot/2.0)');
    await open(d, 'card', 'key-2', 'Mozilla/5.0 (iPhone) Safari/604.1');
    expect(sessions.rows.map((r) => r.is_scanner)).toEqual([true, false]);
  });

  it('the stored key is what the caller passed (an HMAC); the session row itself never carries an IP', async () => {
    const { d, sessions } = timed();
    const r = await open(d, 'card', 'abc123');
    expect(sessions.rows[0].client_key).toBe('abc123');
    expect(Object.keys(r.session)).not.toContain('client_key');
  });

  it('a detection failure is logged with its class and the session is still returned', async () => {
    const { d, sessions } = timed();
    const err = Object.assign(new Error('connection terminated'), { name: 'SequelizeConnectionError' });
    jest.spyOn(sessions, 'markScannerBurst').mockRejectedValue(err);
    const r = await open(d, 'card');
    expect(r).toMatchObject({ resumed: false, session: { is_scanner: false } });
    const failed = lines().find((l) => l.event === 'synapse_connect_scanner_detect_failed');
    expect(failed).toMatchObject({ level: 'warn', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  });
});

describe('createSession and getSession', () => {
  it('create then get returns the same row; an uppercase id finds it too', async () => {
    const { d } = deps();
    const s = await createSession(DEFAULT_ID, CID, d);
    expect(await getSession(s.id, d)).toEqual(s);
    expect(await getSession(s.id.toUpperCase(), d)).toEqual(s);
  });
  it('get returns null for empty, malformed and unknown ids without reading the store', async () => {
    const { d } = deps();
    const spy = jest.spyOn(d.sessions, 'findById');
    expect(await getSession(undefined, d)).toBeNull();
    expect(await getSession('', d)).toBeNull();
    expect(await getSession('nope', d)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
