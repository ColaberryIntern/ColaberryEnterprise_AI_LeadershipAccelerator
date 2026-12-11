/**
 * EI4b (CC-20261205-sch1): IntakeProgressPoster on an in-memory world (claims, rows, cursor, Basecamp comments).
 * Each source once; a re-run posts nothing; the hourly cap folds; Basecamp down retries and pauses; digests on active
 * days only; identity first. EI4b attempt 2: a post never carries the ask (fixed text, the time, the company and the
 * record link only); the digest posts at 17:00 CT, not 16:59; the stall is logged once however long it lasts.
 */
import {
  runIntakeProgress, tabText, tabKey, digestText, foldedKey, intakeMarker, intakeFooter, CAP_PER_HOUR, COMPANY_CAP,
  type IntakeProgressDeps, type IntakeCursor, type ProgressIntake,
} from '../intakeProgressPoster';
import type { TabActivityRow } from '../intakeTabActivity';
import { intakeProgressFlags } from '../intakeProgressFlags';

const ID = '11111111-2222-4333-8444-555555555555';
const ID2 = '22222222-2222-4333-8444-555555555555';
const I: ProgressIntake = { id: ID, bucket: '49670056', listId: '9001', understandingId: 'u-1' };
// Wednesday 2026-12-09, 10:00 CT (16:00Z)
const T0 = Date.parse('2026-12-09T16:00:00Z');

function world(opts: { intakes?: ProgressIntake[] } = {}) {
  let now = T0;
  const claims = new Map<string, number>(); // `${intake}|${key}` → claimed at
  const rows: TabActivityRow[] = [];
  const cursors = new Map<string, IntakeCursor>();
  const comments: Array<{ intake: string; html: string }> = [];
  const logs: Array<[string, string, Record<string, unknown>, string | undefined]> = [];
  const state = { cc: null as string | null, postFails: 0, postError: 'UpstreamUnavailable', timeoutLands: false, identity: 'match' as string, readFails: new Set<string>() };
  const posterKey = (k: string) => /^(tab|cc_ready|fold|digest):/.test(k);
  const deps: IntakeProgressDeps = {
    enabled: () => true,
    intakes: async () => opts.intakes ?? [I],
    cursor: async (id) => cursors.get(id) ?? null,
    saveCursor: async (id, c) => { cursors.set(id, JSON.parse(JSON.stringify(c))); },
    activity: async (id, since) => {
      if (state.readFails.has(id)) throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' });
      return rows.filter((r) => r.intake_id === id && (since === null || r.at_minute >= since)).sort((a, b) => a.at_minute.localeCompare(b.at_minute));
    },
    ccReady: async () => state.cc,
    handledKeys: async (id) => new Set([...claims.keys()].filter((k) => k.startsWith(id + '|')).map((k) => k.slice(id.length + 1))),
    recentPosts: async (id, since) => [...claims.entries()].filter(([k, at]) => k.startsWith(id + '|') && posterKey(k.slice(id.length + 1)) && at > Date.parse(since)).length,
    claim: async (id, k) => { if (claims.has(`${id}|${k}`)) return false; claims.set(`${id}|${k}`, now); return true; },
    release: async (id, k) => { claims.delete(`${id}|${k}`); },
    post: async (i, html) => {
      if (state.postFails > 0) {
        state.postFails--;
        if (state.postError === 'TimeoutError' && state.timeoutLands) comments.push({ intake: i.id, html });
        throw Object.assign(new Error('bc'), { error_class: state.postError });
      }
      comments.push({ intake: i.id, html });
    },
    findMarker: async (i, m) => comments.some((c) => c.intake === i.id && c.html.includes(m)),
    identity: async () => state.identity as 'match',
    now: () => new Date(now),
    log: (level, event, context, errorClass) => { logs.push([level, event, context, errorClass]); },
  };
  const add = (kind: TabActivityRow['kind'], state2: TabActivityRow['state'] = '', ask: string | null = null, atMs = now, id = ID) => {
    const at = new Date(Math.floor(atMs / 60_000) * 60_000).toISOString();
    rows.push({ intake_id: id, kind, state: state2, ask, at_minute: at });
  };
  return { deps, claims, rows, cursors, comments, logs, state, add, run: () => runIntakeProgress(deps), tick: (ms: number) => { now += ms; }, at: (ms: number) => { now = ms; } };
}

describe('intakeProgressPoster: what it posts', () => {
  it('each source posts once, as text with its marker; working is never posted; a re-run posts nothing', async () => {
    const w = world();
    await w.run(); // first scan: a baseline cursor, nothing to post yet
    w.add('tab_opened'); w.add('brief_opened'); w.add('tab_state', 'working');
    w.tick(60_000); w.add('tab_state', 'needs', 'Which pilot first?');
    await w.run();
    expect(w.comments.map((c) => c.html.split('<br>')[0])).toEqual([
      '🖥️ Ali opened the work tab · Dec 9, 10:00 AM CT', '📋 Brief opened · Dec 9, 10:00 AM CT',
      '⏳ The work tab is waiting on Ali. · Dec 9, 10:01 AM CT']);
    for (const c of w.comments) expect(c.html).toMatch(/<br><em>ref \[intake-prog:tab:[a-z_]+:[a-z-]+:2026-12-09T16:0[01]:00\.000Z\]<\/em>$/);
    w.tick(60_000); w.add('tab_state', 'stopped', 'Drafted the options'); w.state.cc = 'proj-7';
    w.tick(3_600_000); // a fresh hour of room
    await w.run();
    expect(w.comments.slice(3).map((c) => c.html.split('<br>')[0])).toEqual([
      '✅ The work tab finished a step. · Dec 9, 10:02 AM CT', '🧭 The Command Center is ready']);
    expect(w.comments[4].html).toContain(intakeMarker('cc_ready:proj-7'));
    const n = w.comments.length;
    await w.run(); await w.run();
    expect(w.comments.length).toBe(n);
    expect(w.comments.some((c) => /working/i.test(c.html))).toBe(false);
  });

  it('EI4b attempt 2: no part of the ask reaches Basecamp, in the needs, stopped or digest posts; each carries the footer', async () => {
    const RECORD = `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}`;
    const ASK = 'price 750 per seat, Fee: 4500, call 214-555-0199, 48 grand, Jamie Morse, bit.ly/abc';
    const w = world({ intakes: [{ ...I, company: 'Middlesex Glass', recordUrl: RECORD }] });
    await w.run();
    w.add('tab_state', 'needs', ASK); w.tick(60_000); w.add('tab_state', 'stopped', ASK);
    await w.run();
    w.at(Date.parse('2026-12-09T23:00:00Z')); // 17:00 CT: the digest
    await w.run();
    expect(w.comments.map((c) => c.html.split('<br>')[0])).toEqual([
      '⏳ The work tab is waiting on Ali. · Dec 9, 10:00 AM CT', '✅ The work tab finished a step. · Dec 9, 10:01 AM CT',
      '🗓️ Today in the work tab: 1 wait on Ali, 1 step finished.']);
    const tokens = ASK.split(/[\s,]+/).filter(Boolean);
    expect(tokens).toHaveLength(13);
    for (const c of w.comments) {
      for (const t of tokens) expect(c.html).not.toContain(t);
      expect(c.html).toContain(`<br>Middlesex Glass · <a href="${RECORD}">Customer record</a><br><em>ref `);
    }
  });

  it('intakeFooter: company (escaped, capped) and an https record link, each only when present and valid', () => {
    const RECORD = `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}`;
    expect(intakeFooter({ company: '  Acme  & <Co> ', recordUrl: RECORD })).toBe(`<br>Acme &amp; &lt;Co&gt; · <a href="${RECORD}">Customer record</a>`);
    expect(intakeFooter({ company: 'Acme', recordUrl: null })).toBe('<br>Acme');
    expect(intakeFooter({ company: null, recordUrl: RECORD })).toBe(`<br><a href="${RECORD}">Customer record</a>`);
    expect(intakeFooter({})).toBe('');
    expect(intakeFooter({ company: '   ' })).toBe('');
    for (const bad of [RECORD.replace('https', 'http'), 'javascript:alert(1)', 'https://evil.example/phish', `${RECORD}/x`]) {
      expect(intakeFooter({ company: 'Acme', recordUrl: bad })).toBe('<br>Acme');
    }
    expect(intakeFooter({ company: 'y'.repeat(300) })).toBe(`<br>${'y'.repeat(COMPANY_CAP)}`);
  });

  it('a needs or stopped with no ask ends in a full stop; an unknown kind posts nothing', () => {
    expect(tabText({ kind: 'tab_state', state: 'needs', at_minute: '2026-12-09T16:00:00.000Z' })).toBe('⏳ The work tab is waiting on Ali. · Dec 9, 10:00 AM CT');
    expect(tabText({ kind: 'tab_state', state: 'working', at_minute: '2026-12-09T16:00:00.000Z' })).toBeNull();
    expect(tabText({ kind: 'other' as any, state: '', at_minute: '2026-12-09T16:00:00.000Z' })).toBeNull();
    expect(tabKey({ kind: 'tab_opened', state: '', at_minute: '2026-12-09T16:00:00.000Z' })).toBe('tab:tab_opened:-:2026-12-09T16:00:00.000Z');
  });

  it('a key claimed outside the run (another process, after the read) is held: nothing posted, not a failure', async () => {
    const w = world();
    await w.run();
    w.add('tab_opened');
    const key = tabKey(w.rows[w.rows.length - 1]);
    const claim = w.deps.claim;
    w.deps.claim = async (id, k) => { if (k === key) { w.claims.set(`${id}|${k}`, 0); return false; } return claim(id, k); };
    const sum = await w.run();
    expect(w.comments).toEqual([]);
    expect(sum).toMatchObject({ posted: 0, failed: 0 });
    expect(w.cursors.get(ID)!.failures).toBe(0);
    expect(w.logs.filter(([, e]) => e === 'intake_progress_post_failed')).toEqual([]);
  });

  it('first scan: a Command Center already ready is history, claimed and never posted', async () => {
    const w = world();
    w.state.cc = 'proj-old';
    await w.run(); await w.run();
    expect(w.comments).toEqual([]);
    expect(w.claims.has(`${ID}|cc_ready:proj-old`)).toBe(true);
    w.state.cc = 'proj-new'; // a NEW build later is news
    await w.run();
    expect(w.comments.map((c) => c.html.split('<br>')[0])).toEqual(['🧭 The Command Center is ready']);
  });
});

describe('intakeProgressPoster: the cap', () => {
  it(`posts ${CAP_PER_HOUR} per rolling hour, then folds what waited into ONE "+N more"; folded events never post`, async () => {
    const w = world();
    await w.run();
    for (let k = 0; k < 6; k++) { w.add('tab_state', k % 2 ? 'stopped' : 'needs', `ask ${k}`, T0 + k * 60_000); }
    await w.run();
    expect(w.comments).toHaveLength(CAP_PER_HOUR);
    expect(w.cursors.get(ID)!.overflow).toBe(true);
    w.tick(30 * 60_000);
    await w.run(); // still no room inside the hour
    expect(w.comments).toHaveLength(CAP_PER_HOUR);
    w.tick(31 * 60_000);
    await w.run();
    expect(w.comments).toHaveLength(CAP_PER_HOUR + 1);
    expect(w.comments[CAP_PER_HOUR].html).toMatch(/^➕ 2 more updates from the work tab since Dec 9, 10:04 AM CT<br><em>ref \[intake-prog:fold:tab:/);
    const folded = [...w.claims.keys()].filter((k) => k.includes('|f:'));
    expect(folded).toHaveLength(2);
    expect(w.cursors.get(ID)!.overflow).toBe(false);
    w.tick(3_600_000); await w.run();
    expect(w.comments).toHaveLength(CAP_PER_HOUR + 1); // folded ones never come back as posts
    expect(foldedKey('tab:x')).toBe('f:tab:x');
  });
});

describe('intakeProgressPoster: failure', () => {
  it('Basecamp down: released, the cursor stays, the next run posts it; the stall is logged once, at run 3, not again at 4 or 5', async () => {
    const w = world();
    await w.run();
    w.add('tab_opened');
    w.state.postFails = 5;
    for (let r = 0; r < 5; r++) { await w.run(); w.tick(15 * 60_000); }
    expect(w.comments).toEqual([]);
    expect(w.claims.size).toBe(0);
    expect(w.cursors.get(ID)!.failures).toBe(5);
    expect(w.cursors.get(ID)!.lastActivityAt).toBe('2026-12-09T16:00:00.000Z');
    expect(w.logs.filter(([, e]) => e === 'intake_progress_stalled')).toEqual([['error', 'intake_progress_stalled', { intake_id: ID, failures: 3 }, 'UpstreamUnavailable']]);
    expect(w.logs.filter(([, e]) => e === 'intake_progress_post_failed')).toHaveLength(5);
    await w.run();
    expect(w.comments).toHaveLength(1);
    expect(w.cursors.get(ID)!.failures).toBe(0);
  });

  it('a TIMED-OUT post that landed is found by its marker and kept: never posted twice', async () => {
    const w = world();
    await w.run();
    w.add('brief_opened');
    w.state.postFails = 1; w.state.postError = 'TimeoutError'; w.state.timeoutLands = true;
    await w.run();
    // Found on THIS run: the claim is kept, nothing is left unsure, and it is not logged as a failure.
    expect(w.claims.has(`${ID}|${tabKey(w.rows[0])}`)).toBe(true);
    expect(w.cursors.get(ID)!.unsure).toEqual([]);
    expect(w.logs.some((l) => l[1] === 'intake_progress_post_failed')).toBe(false);
    await w.run();
    expect(w.comments).toHaveLength(1);
    expect(w.claims.has(`${ID}|${tabKey(w.rows[0])}`)).toBe(true);
  });

  it('a timed-out post NOT seen is released and kept unsure; the next run looks first and finds it if it landed late', async () => {
    const w = world();
    await w.run();
    w.add('brief_opened');
    w.state.postFails = 1; w.state.postError = 'TimeoutError';
    await w.run();
    const key = tabKey(w.rows[0]);
    expect(w.cursors.get(ID)!.unsure).toEqual([key]);
    expect(w.claims.size).toBe(0);
    w.comments.push({ intake: ID, html: `late<br><em>ref ${intakeMarker(key)}</em>` }); // it landed after all
    await w.run();
    expect(w.comments).toHaveLength(1);
    expect(w.cursors.get(ID)!.unsure).toEqual([]);
  });

  it('identity not Ali (or unknown, or the check throws): nothing posted, nothing moved, one warn', async () => {
    for (const who of ['mismatch', 'unknown', 'throws']) {
      const w = world();
      w.add('tab_opened');
      if (who === 'throws') w.deps.identity = async () => { throw new Error('x'); };
      else w.state.identity = who;
      const sum = await w.run();
      expect(sum.intakes).toBe(0);
      expect(w.comments).toEqual([]);
      expect(w.cursors.size).toBe(0);
      expect(w.logs.map(([, e, c, cls]) => [e, c.identity, cls])).toEqual([['intake_progress_identity_unconfirmed', who === 'throws' ? 'unknown' : who, 'BasecampIdentityUnconfirmed']]);
    }
  });

  it('INTAKE_PROGRESS_POSTS=off: logs intake_progress_disabled and reads nothing', async () => {
    const w = world();
    w.deps.enabled = () => false;
    const spy = jest.spyOn(w.deps, 'intakes');
    await w.run();
    expect(spy).not.toHaveBeenCalled();
    expect(w.logs.map(([, e]) => e)).toEqual(['intake_progress_disabled']);
  });

  it('a read failure skips that intake only; the others still post', async () => {
    const I2 = { ...I, id: ID2, listId: '9002' };
    const w = world({ intakes: [I, I2] });
    await w.run();
    w.add('tab_opened'); w.add('tab_opened', '', null, T0, ID2);
    w.state.readFails.add(ID);
    const sum = await w.run();
    expect(sum).toMatchObject({ intakes: 2, skipped: 1, posted: 1 });
    expect(w.comments.map((c) => c.intake)).toEqual([ID2]);
    expect(w.logs.find(([, e]) => e === 'intake_progress_intake_skipped')![3]).toBe('SequelizeConnectionError');
  });
});

describe('intakeProgressPoster: the digest', () => {
  it('after 17:00 CT on a day with tab activity: one digest, once; nothing before 17:00 or on a quiet day', async () => {
    const w = world();
    await w.run();
    w.add('tab_opened'); w.add('tab_state', 'working'); w.add('tab_state', 'needs', 'q');
    await w.run(); // 10:00 CT: no digest
    expect(w.comments.some((c) => c.html.startsWith('🗓️'))).toBe(false);
    w.at(Date.parse('2026-12-09T23:05:00Z')); // 17:05 CT
    await w.run();
    // A re-run the same evening does no digest work at all (lastDigestOn), not even a claim attempt.
    const claim = w.deps.claim; let tries = 0; w.deps.claim = async (id, k) => { if (k.startsWith('digest:')) tries++; return claim(id, k); };
    await w.run();
    expect(tries).toBe(0);
    const d = w.comments.filter((c) => c.html.startsWith('🗓️'));
    expect(d).toHaveLength(1);
    expect(d[0].html).toMatch(/^🗓️ Today in the work tab: 1 time the tab was opened, 1 wait on Ali, 1 working spell\.<br><em>ref \[intake-prog:digest:2026-12-09\]/);
    expect(w.cursors.get(ID)!.lastDigestOn).toBe('2026-12-09');
    w.at(Date.parse('2026-12-10T23:05:00Z')); // the next day, quiet
    const before = w.comments.length;
    await w.run();
    expect(w.comments).toHaveLength(before); // nothing of any kind is posted on a quiet day
    expect(w.cursors.get(ID)!.lastDigestOn).toBe('2026-12-09');
  });

  it('the digest hour is 17:00 CT exactly: a run at 16:59 posts none, the run at 17:00 posts one', async () => {
    const w = world();
    await w.run();
    w.add('tab_opened');
    await w.run();
    w.at(Date.parse('2026-12-09T22:59:00Z')); // 16:59 CT
    await w.run();
    expect(w.comments.filter((c) => c.html.startsWith('🗓️'))).toHaveLength(0);
    expect(w.cursors.get(ID)!.lastDigestOn).toBeNull();
    w.at(Date.parse('2026-12-09T23:00:00Z')); // 17:00 CT
    await w.run();
    expect(w.comments.filter((c) => c.html.startsWith('🗓️'))).toHaveLength(1);
    expect(w.cursors.get(ID)!.lastDigestOn).toBe('2026-12-09');
  });
  it('digestText: null on a quiet day; plural words', () => {
    expect(digestText([])).toBeNull();
    expect(digestText([{ kind: 'brief_opened', state: '' }, { kind: 'brief_opened', state: '' }, { kind: 'tab_state', state: 'stopped' }]))
      .toBe('🗓️ Today in the work tab: 2 Briefs opened, 1 step finished.');
  });
});

describe('intakeProgressFlags (the stale chip and "Basecamp updates paused")', () => {
  const reads = (latest: Record<string, string>, fails: Record<string, number>) => ({
    latest: async () => new Map(Object.entries(latest)), failures: async () => new Map(Object.entries(fails)),
  });
  // Friday 2026-12-04 15:00 CT
  const FRI = '2026-12-04T21:00:00.000Z';

  it('2 working days with no activity → noUpdateSince; a weekend alone never fires it', async () => {
    const i = { id: ID, updated_at: FRI };
    const mon = await intakeProgressFlags([i], new Date('2026-12-07T18:00:00Z'), reads({}, {}));
    expect(mon.get(ID)).toEqual({ noUpdateSince: null, updatesPaused: false }); // Fri → Mon: 1 working day
    const tue = await intakeProgressFlags([i], new Date('2026-12-08T18:00:00Z'), reads({}, {}));
    expect(tue.get(ID)).toEqual({ noUpdateSince: FRI, updatesPaused: false });
  });

  it('the newest of the row change and the tab reports counts; signed and lost are never stale; 3 failures = paused', async () => {
    const now = new Date('2026-12-09T18:00:00Z');
    const m = await intakeProgressFlags([
      { id: 'a', updated_at: FRI }, { id: 'b', updated_at: FRI, signed_at: FRI }, { id: 'c', updated_at: FRI, lost_at: FRI }, { id: 'd', updated_at: null },
    ], now, reads({ a: '2026-12-09T15:00:00.000Z' }, { b: 3, d: 2 }));
    expect(m.get('a')).toEqual({ noUpdateSince: null, updatesPaused: false });
    expect(m.get('b')).toEqual({ noUpdateSince: null, updatesPaused: true });
    expect(m.get('c')).toEqual({ noUpdateSince: null, updatesPaused: false });
    expect(m.get('d')).toEqual({ noUpdateSince: null, updatesPaused: false }); // no activity known: not stale
  });

  it('a failed read gives no flags and one warn, never a throw', async () => {
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const m = await intakeProgressFlags([{ id: ID }], new Date(), { latest: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }, failures: async () => new Map() });
    expect(m.get(ID)).toEqual({ noUpdateSince: null, updatesPaused: false });
    expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'intake_progress_flags_failed', error_class: 'TimeoutError' });
    spy.mockRestore();
    expect(await intakeProgressFlags([], new Date(), reads({}, {}))).toEqual(new Map());
  });
});
