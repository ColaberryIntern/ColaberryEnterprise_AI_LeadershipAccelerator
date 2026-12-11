import { CAP_PER_HOUR, ctMidnight, digestText, eventText, progressMarker, runGovProgress, withRef, type Activity, type Cursor, type DoneTab, type ProgressDeps } from '../govProgressPoster';
import { ctParts, progressFlags, workingDaysSince } from '../govProgressFlags';

/**
 * GP4 (CC-20261205-sch1): the gov progress poster. Each event kind posts once and a second run posts nothing; the cap
 * folds what does not fit into one "+N more"; Basecamp down → nothing advances and the next run retries; the digest once
 * on an active day, none on a quiet one; the 2-working-day flag across a weekend; no pricing; identity mismatch → nothing.
 */
const P = '11111111-1111-4111-8111-111111111111';
const TICKET = { id: 't1', bucket: '9', todoId: '77' };
// Tuesday 2026-12-08, 10:00 Central (16:00Z).
const T0 = new Date('2026-12-08T16:00:00.000Z');
const at = (min: number) => new Date(T0.getTime() - (60 - min) * 60_000).toISOString(); // inside the hour before T0

function world(o: { acts?: Activity[]; done?: DoneTab[]; cursor?: Cursor | null; now?: Date } = {}) {
  const state = {
    acts: o.acts ?? [] as Activity[],
    done: o.done ?? [] as DoneTab[],
    cursor: (o.cursor === undefined ? { lastScanAt: at(0), lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } : o.cursor) as Cursor | null,
    keys: new Map<string, Date>(), // event_key -> posted_at
    posts: [] as string[],
    logs: [] as Array<[string, string, string | undefined]>,
    now: o.now ?? T0,
    failPost: 0 as number | ((html: string) => Error | null),
    bc: [] as string[], // every comment that reached Basecamp, full HTML (marker included)
    landThenTimeout: 0, // GP4 attempt 2: the next N posts reach Basecamp and still throw TimeoutError
    findFails: 0, // the next N marker lookups throw
    findClass: 'TimeoutError', // ...with this error class
    identity: 'match' as 'match' | 'mismatch' | 'unknown',
  };
  const deps: ProgressDeps = {
    enabled: () => true,
    contracts: async () => [{ projectId: P, title: 'Herriman', ticket: TICKET }],
    cursor: async () => (state.cursor ? { ...state.cursor, doneTabs: [...state.cursor.doneTabs] } : null),
    saveCursor: async (_p, c) => { state.cursor = { ...c, doneTabs: [...c.doneTabs] }; },
    activity: async (_p, since) => state.acts.filter((a) => a.at >= since).sort((a, b) => a.at.localeCompare(b.at)),
    doneTabs: async () => state.done,
    handledKeys: async () => new Set(state.keys.keys()),
    recentPosts: async (_t, since) => [...state.keys].filter(([k, d]) => k.startsWith('prog:') && d.toISOString() > since).length,
    claim: async (_t, k) => { if (state.keys.has(k)) return false; state.keys.set(k, state.now); return true; },
    release: async (_t, k) => { state.keys.delete(k); },
    post: async (_t, html) => {
      const f = state.failPost;
      const err = typeof f === 'function' ? f(html) : f > 0 ? Object.assign(new Error('BC 503'), { errorClass: 'UpstreamUnavailable' }) : null;
      if (typeof f === 'number' && f > 0) state.failPost = f - 1;
      if (err) throw err;
      state.bc.push(html); state.posts.push(html.replace(/<br><em>ref .*<\/em>$/, ''));
      if (state.landThenTimeout > 0) { state.landThenTimeout--; throw Object.assign(new Error('BC POST timed out'), { errorClass: 'TimeoutError' }); }
      return 'c' + state.posts.length;
    },
    findMarker: async (_t, marker) => {
      if (state.findFails > 0) { state.findFails--; throw Object.assign(new Error('BC GET failed'), { errorClass: state.findClass }); }
      return state.bc.some((h) => h.includes(marker));
    },
    identity: async () => state.identity,
    now: () => state.now,
    log: (level, event, _c, ec) => { state.logs.push([level, event, ec]); },
  };
  return { state, deps };
}
const tab = (id: string, min: number, n = 2, label = 'Draft'): Activity => ({ kind: 'tab_started', id, at: at(min), who: 'Ama', tabNumber: n, tabLabel: label });
const ver = (id: string, min: number, title = 'Technical Approach', v = 3): Activity => ({ kind: 'doc_version', id, at: at(min), who: 'Kofi', docTitle: title, version: v });
const gap = (id: string, min: number): Activity => ({ kind: 'gap_resolved', id, at: at(min), who: 'Ama' });
const bun = (id: string, min: number): Activity => ({ kind: 'bundle', id, at: at(min), who: null });

describe('each event kind posts once; a second run posts nothing', () => {
  it('tab started, tab finished, a version, an answered question, a source file', async () => {
    const w = world({ acts: [tab('w1', 10), ver('v1', 20), gap('g1', 30)], done: [{ key: 'orient', number: 1, label: 'Orient', who: 'Ama' }] });
    let s = await runGovProgress(w.deps);
    expect(s.posted).toBe(4);
    expect(w.state.posts.join('\n')).toMatch(/▶️ Tab 2 Draft started by Ama · /);
    expect(w.state.posts.join('\n')).toMatch(/📄 Technical Approach v3 saved by Kofi/);
    expect(w.state.posts.join('\n')).toMatch(/💬 A question was answered by Ama/);
    expect(w.state.posts.join('\n')).toMatch(/✅ Tab 1 Orient finished by Ama/);
    expect(w.state.cursor!.doneTabs).toEqual(['orient']);
    w.state.now = new Date(T0.getTime() + 2 * 3_600_000); // room again
    s = await runGovProgress(w.deps);
    expect(s.posted).toBe(0); expect(w.state.posts).toHaveLength(4);
    w.state.acts.push(bun('b1', 90)); w.state.acts[3].at = new Date(T0.getTime() + 3_600_000).toISOString();
    s = await runGovProgress(w.deps);
    expect(s.posted).toBe(1); expect(w.state.posts.at(-1)).toMatch(/📦 A new source file was added/);
  });
  it('a contract\'s first scan only sets the cursor: history is never replayed', async () => {
    const w = world({ cursor: null, acts: [tab('w1', 10), ver('v1', 20)], done: [{ key: 'orient', number: 1, label: 'Orient', who: null }] });
    const s = await runGovProgress(w.deps);
    expect(s.posted).toBe(0); expect(w.state.posts).toHaveLength(0);
    expect(w.state.cursor).toMatchObject({ lastScanAt: T0.toISOString(), doneTabs: ['orient'], failures: 0 });
  });
  it('an event already claimed by an overlapping run is not posted again', async () => {
    const w = world({ acts: [tab('w1', 10)] }); w.state.keys.set('prog:tab_started:w1', T0);
    expect((await runGovProgress(w.deps)).posted).toBe(0);
  });
});

describe('the rate cap', () => {
  it(`posts ${CAP_PER_HOUR}, holds the 5th, and folds it into "+1 more" on the next run with room`, async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2), ver('v2', 3), gap('g1', 4), gap('g2', 5)] });
    await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(4); expect(w.state.cursor!.overflow).toBe(true);
    expect(w.state.cursor!.lastScanAt).toBe(at(5)); // stops AT the one still waiting
    await runGovProgress(w.deps); // same hour: no room
    expect(w.state.posts).toHaveLength(4);
    w.state.now = new Date(T0.getTime() + 2 * 3_600_000);
    const s = await runGovProgress(w.deps);
    expect(s.folded).toBe(1);
    expect(w.state.posts.at(-1)).toMatch(/^➕ 1 more update on this contract since /);
    expect(w.state.keys.has('progf:gap_resolved:g2')).toBe(true);
    expect(w.state.cursor!.overflow).toBe(false);
    expect((await runGovProgress(w.deps)).posted + (await runGovProgress(w.deps)).folded).toBe(0); // folded, never posted later
    expect(w.state.posts).toHaveLength(5);
  });
  it('a failed post never marks the rest as overflow: the next run posts them one by one, not as a fold', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2), ver('v2', 3), gap('g1', 4), gap('g2', 5), bun('b1', 6)] });
    w.state.failPost = 1;
    await runGovProgress(w.deps);
    expect(w.state.cursor!.overflow).toBe(false);
    await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(4);
    expect(w.state.posts.some((p) => p.startsWith('➕'))).toBe(false);
  });
  it('a fold an overlapping run already claimed: the cursor moves past those events and overflow clears', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2)], cursor: { lastScanAt: at(0), lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: true, failures: 0 } });
    w.state.keys.set('prog:fold:doc_version:v1', new Date(T0.getTime() - 3 * 3_600_000));
    const s = await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(0);
    expect(s.folded).toBe(0); // the other run counted it, not this one
    expect([...w.state.keys.keys()].filter((k) => k.startsWith('progf:'))).toEqual([]);
    expect(w.state.cursor).toMatchObject({ overflow: false, lastScanAt: at(2) });
  });
  it('what was posted in the last hour counts against the cap', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2)] });
    for (const k of ['prog:a:1', 'prog:a:2', 'prog:a:3']) w.state.keys.set(k, new Date(T0.getTime() - 10 * 60_000));
    w.state.keys.set('digest:2026-12-07', new Date(T0.getTime() - 10 * 60_000)); // a digest is not a progress post
    await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(1); expect(w.state.cursor!.overflow).toBe(true);
  });
});

describe('Basecamp down', () => {
  it('nothing advances past the failed event, the claim is released, and the next run posts it', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2)] });
    w.state.failPost = 1;
    let s = await runGovProgress(w.deps);
    expect(s.failed).toBe(1); expect(w.state.posts).toHaveLength(0);
    expect(w.state.keys.size).toBe(0);
    expect(w.state.cursor).toMatchObject({ lastScanAt: at(1), failures: 1 });
    expect(w.state.logs.some(([l, e, c]) => l === 'warn' && e === 'gov_progress_post_failed' && c === 'UpstreamUnavailable')).toBe(true);
    s = await runGovProgress(w.deps);
    expect(s.posted).toBe(2); expect(w.state.cursor!.failures).toBe(0);
  });
  it('three failed runs in a row log gov_progress_stalled once and set the paused flag', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.failPost = 99;
    for (let i = 0; i < 4; i++) await runGovProgress(w.deps);
    expect(w.state.logs.filter(([l, e]) => l === 'error' && e === 'gov_progress_stalled')).toHaveLength(1);
    expect(progressFlags({ lastActivityAt: null, failures: w.state.cursor!.failures }, T0).updatesPaused).toBe(true);
    expect(progressFlags({ lastActivityAt: null, failures: 2 }, T0).updatesPaused).toBe(false);
  });
  it('the identity guard (token not Ali\'s) → nothing posted, claim released', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.failPost = () => Object.assign(new Error('Refusing POST'), { errorClass: 'BasecampIdentityMismatch' });
    await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(0); expect(w.state.keys.size).toBe(0);
    expect(w.state.logs.some(([, e, c]) => e === 'gov_progress_post_failed' && c === 'BasecampIdentityMismatch')).toBe(true);
  });
  it('the logged class is errorClass or the name; a snake error_class is not read (bcTimeBudget snake:false)', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.failPost = () => Object.assign(new Error('x'), { error_class: 'RateLimitError' });
    await runGovProgress(w.deps);
    expect(w.state.logs.some(([, e, c]) => e === 'gov_progress_post_failed' && c === 'Error')).toBe(true);
  });
  it('a read failure skips the contract (logged), the run goes on', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.deps.activity = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
    const s = await runGovProgress(w.deps);
    expect(s.skipped).toBe(1); expect(w.state.logs.some(([, e, c]) => e === 'gov_progress_contract_skipped' && c === 'TimeoutError')).toBe(true);
  });
  it('GOV_PROGRESS_POSTS=off: logged and nothing read or posted', async () => {
    const w = world({ acts: [tab('w1', 1)] }); w.deps.enabled = () => false;
    const contracts = jest.spyOn(w.deps, 'contracts');
    await runGovProgress(w.deps);
    expect(contracts).not.toHaveBeenCalled(); expect(w.state.logs.map((l) => l[1])).toEqual(['gov_progress_disabled']);
  });
});

describe('the end-of-day digest', () => {
  // Tuesday 2026-12-08 17:30 Central = 23:30Z.
  const EVENING = new Date('2026-12-08T23:30:00.000Z');
  it('once on an active day, after 17:00 Central', async () => {
    const w = world({ now: EVENING, acts: [{ ...tab('w1', 0), at: '2026-12-08T15:00:00.000Z' }, { ...ver('v1', 0), at: '2026-12-08T18:00:00.000Z' }, { ...ver('v2', 0), at: '2026-12-08T19:00:00.000Z' }],
      cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
    let s = await runGovProgress(w.deps);
    expect(s.digests).toBe(1);
    expect(w.state.posts.at(-1)).toBe('🗓️ Today on this contract: 1 tab started, 2 document versions saved.');
    expect(w.state.cursor!.lastDigestOn).toBe('2026-12-08');
    s = await runGovProgress(w.deps);
    expect(s.digests).toBe(0); expect(w.state.posts).toHaveLength(1);
  });
  it('once posted, later runs that evening do not even try to claim it again', async () => {
    const w = world({ now: EVENING, acts: [{ ...ver('v1', 0), at: '2026-12-08T18:00:00.000Z' }],
      cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
    await runGovProgress(w.deps);
    const claim = jest.spyOn(w.deps, 'claim');
    await runGovProgress(w.deps);
    expect(claim.mock.calls.filter(([, k]) => k.startsWith('digest:'))).toEqual([]);
  });
  it('a tab finished on an earlier day is not counted in today\'s summary', async () => {
    const w = world({ now: EVENING, acts: [{ ...ver('v1', 0), at: '2026-12-08T18:00:00.000Z' }], done: [{ key: 'orient', number: 1, label: 'Orient', who: 'Ama' }],
      cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: ['orient'], overflow: false, failures: 0 } });
    w.state.keys.set('prog:tab_done:orient', new Date('2026-12-07T15:00:00.000Z'));
    await runGovProgress(w.deps);
    expect(w.state.posts.at(-1)).toBe('🗓️ Today on this contract: 1 document version saved.');
  });
  it('no summary in a run whose progress post failed (Basecamp is down; the next run tries both)', async () => {
    const w = world({ now: EVENING, acts: [{ ...ver('v1', 0), at: '2026-12-08T23:00:00.000Z' }],
      cursor: { lastScanAt: '2026-12-08T22:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
    w.state.failPost = 1;
    const claim = jest.spyOn(w.deps, 'claim');
    await runGovProgress(w.deps);
    expect(claim.mock.calls.filter(([, k]) => k.startsWith('digest:'))).toEqual([]);
    await runGovProgress(w.deps);
    expect(w.state.posts).toHaveLength(2);
    expect(w.state.posts[0]).toMatch(/^📄 /); expect(w.state.posts[1]).toMatch(/^🗓️ Today on this contract/);
  });
  it('none on a quiet day, and none before 17:00', async () => {
    const quiet = world({ now: EVENING, acts: [{ ...tab('w1', 0), at: '2026-12-07T15:00:00.000Z' }],
      cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
    expect((await runGovProgress(quiet.deps)).digests).toBe(0);
    const early = world({ acts: [tab('w1', 1)] }); // 10:00 Central
    await runGovProgress(early.deps);
    expect(early.state.posts.some((p) => p.startsWith('🗓️'))).toBe(false);
  });
  it('digestText: counts by kind; null when nothing happened', () => {
    expect(digestText([])).toBeNull();
    expect(digestText([gap('a', 1), gap('b', 2), bun('c', 3), { kind: 'tab_done', id: 'draft', at: at(4), who: null }]))
      .toBe('🗓️ Today on this contract: 1 tab finished, 2 questions answered, 1 source file added.');
  });
  it('ctMidnight is 00:00 Central in standard and daylight time', () => {
    expect(ctMidnight('2026-12-08').toISOString()).toBe('2026-12-08T06:00:00.000Z');
    expect(ctMidnight('2026-07-08').toISOString()).toBe('2026-07-08T05:00:00.000Z');
  });
});

describe('no pricing ever reaches a post', () => {
  it('a version titled with an amount, a name with an amount: no "$" and no digits-with-commas in the post', async () => {
    const w = world({ acts: [ver('v1', 1, 'Price Proposal $250,000', 2), { ...gap('g1', 2), who: 'Total: 48,000' }] });
    await runGovProgress(w.deps);
    const all = w.state.posts.join('\n');
    expect(all).not.toMatch(/\$/); expect(all).not.toMatch(/\d,\d{3}/);
    expect(all).toContain('[pricing hidden]');
  });
  it('eventText escapes names and titles', () => {
    expect(eventText(ver('v', 1, '<img src=x onerror=alert(1)>'))).not.toMatch(/<img/);
  });
});

describe('the stale flag: 2 working days, Monday to Friday, Central', () => {
  const ct = (s: string) => new Date(s);
  it('Friday → Tuesday is 2 (the weekend does not count); Friday → Monday is 1', () => {
    const fri = ct('2026-12-04T20:00:00Z'); // Fri 14:00 CT
    expect(workingDaysSince(fri, ct('2026-12-07T20:00:00Z'))).toBe(1); // Mon
    expect(workingDaysSince(fri, ct('2026-12-08T20:00:00Z'))).toBe(2); // Tue
    expect(workingDaysSince(fri, ct('2026-12-06T20:00:00Z'))).toBe(0); // Sun
    expect(workingDaysSince(ct('2026-12-03T20:00:00Z'), ct('2026-12-07T15:00:00Z'))).toBe(2); // Thu → Mon
  });
  it('flags only at 2 working days; no activity yet is not stale', () => {
    const fri = '2026-12-04T20:00:00.000Z';
    expect(progressFlags({ lastActivityAt: fri, failures: 0 }, ct('2026-12-07T20:00:00Z')).noUpdateSince).toBeNull();
    expect(progressFlags({ lastActivityAt: fri, failures: 0 }, ct('2026-12-08T20:00:00Z')).noUpdateSince).toBe(fri);
    expect(progressFlags({ lastActivityAt: null, failures: 0 }, ct('2026-12-08T20:00:00Z')).noUpdateSince).toBeNull();
    expect(progressFlags(null, ct('2026-12-08T20:00:00Z'))).toEqual({ noUpdateSince: null, updatesPaused: false });
  });
  it('the Central date decides the day (late evening Central is still that day)', () => {
    expect(ctParts(ct('2026-12-09T05:30:00Z')).ymd).toBe('2026-12-08'); // 23:30 CT Tue
    expect(ctParts(ct('2026-12-09T05:30:00Z')).weekday).toBe(2);
  });
});

describe('GP4 attempt 2: a post that timed out may have landed (the ref marker)', () => {
  it('every progress, fold and digest comment ends with its visible "ref [gov-prog:<claim key>]" marker', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    await runGovProgress(w.deps);
    expect(w.state.bc[0]).toMatch(/<br><em>ref \[gov-prog:prog:tab_started:w1\]<\/em>$/);
    expect(progressMarker('digest:2026-12-08')).toBe('[gov-prog:digest:2026-12-08]');
    expect(withRef('x', 'prog:fold:bundle:b1')).toBe('x<br><em>ref [gov-prog:prog:fold:bundle:b1]</em>');
  });
  it('TimeoutError but the comment is there: no second post, the claim is kept, the cursor advances, no failure', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2)] });
    w.state.landThenTimeout = 1;
    const s = await runGovProgress(w.deps);
    expect(s).toMatchObject({ posted: 2, failed: 0 });
    expect(w.state.bc).toHaveLength(2);
    expect(w.state.keys.has('prog:tab_started:w1')).toBe(true);
    expect(w.state.cursor).toMatchObject({ lastScanAt: at(2), failures: 0 });
    await runGovProgress(w.deps);
    expect(w.state.bc).toHaveLength(2); // never posted twice
  });
  it('TimeoutError and the lookup fails too: released, and the next run looks BEFORE posting and finds it', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.landThenTimeout = 1; w.state.findFails = 1;
    let s = await runGovProgress(w.deps);
    expect(s.failed).toBe(1); expect(w.state.keys.has('prog:tab_started:w1')).toBe(false);
    expect(w.state.cursor).toMatchObject({ lastScanAt: at(1), failures: 1 });
    s = await runGovProgress(w.deps);
    expect(w.state.bc).toHaveLength(1); // found by its marker, not posted again
    expect(s).toMatchObject({ posted: 1, failed: 0 });
    expect(w.state.keys.has('prog:tab_started:w1')).toBe(true);
    expect(w.state.cursor!.failures).toBe(0);
  });
  it('GP4 attempt 4: a plain failure (not a timeout) never looks, and neither does the retry: nothing with that key can have landed', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.failPost = 1;
    const find = jest.spyOn(w.deps, 'findMarker');
    await runGovProgress(w.deps);
    expect(w.state.cursor).toMatchObject({ failures: 1, unsure: [] });
    await runGovProgress(w.deps);
    expect(find).not.toHaveBeenCalled(); // attempt 3 looked up every post once failures > 0
    expect(w.state.bc).toHaveLength(1);
    expect(w.state.cursor).toMatchObject({ failures: 0, unsure: [] });
  });
  it('GP4 attempt 4: only the unsure key is looked up; the other events of that run are posted straight away', async () => {
    const w = world({ acts: [tab('w1', 1), ver('v1', 2)] });
    w.state.cursor = { ...w.state.cursor!, failures: 1, unsure: ['prog:tab_started:w1'] };
    const find = jest.spyOn(w.deps, 'findMarker');
    expect(await runGovProgress(w.deps)).toMatchObject({ posted: 2, failed: 0 });
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][1]).toBe(progressMarker('prog:tab_started:w1'));
    expect(w.state.cursor).toMatchObject({ failures: 0, unsure: [] });
  });
  it('a timed-out fold and a timed-out digest are kept the same way', async () => {
    const w = world({ acts: [tab('w1', 1)], cursor: { lastScanAt: at(0), lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: true, failures: 0 } });
    w.state.landThenTimeout = 1;
    const s = await runGovProgress(w.deps);
    expect(s.folded).toBe(1); expect(w.state.keys.has('progf:tab_started:w1')).toBe(true);
    const d = world({ now: new Date('2026-12-08T23:30:00.000Z'), acts: [{ ...ver('v1', 0), at: '2026-12-08T18:00:00.000Z' }],
      cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
    d.state.landThenTimeout = 1;
    expect((await runGovProgress(d.deps)).digests).toBe(1);
    expect(d.state.cursor!.lastDigestOn).toBe('2026-12-08');
    await runGovProgress(d.deps);
    expect(d.state.bc).toHaveLength(1);
  });
});

describe('GP4 attempt 2: the digest boundary is 17:00 Central', () => {
  const day = (iso: string) => world({ now: new Date(iso), acts: [{ ...ver('v1', 0), at: '2026-12-08T18:00:00.000Z' }],
    cursor: { lastScanAt: '2026-12-08T20:00:00.000Z', lastActivityAt: null, lastDigestOn: null, doneTabs: [], overflow: false, failures: 0 } });
  it('16:59 Central: no digest', async () => {
    expect((await runGovProgress(day('2026-12-08T22:59:00.000Z').deps)).digests).toBe(0); // CST = UTC-6
  });
  it('17:00 Central: the digest', async () => {
    expect((await runGovProgress(day('2026-12-08T23:00:00.000Z').deps)).digests).toBe(1);
  });
});

describe('GP4 attempt 2: posts only on a confirmed Ali token', () => {
  it.each(['unknown', 'mismatch'] as const)('identity %s: nothing posted, one warn, the cursor does not move', async (who) => {
    const w = world({ acts: [tab('w1', 1)] });
    w.state.identity = who;
    const before = { ...w.state.cursor! };
    const s = await runGovProgress(w.deps);
    expect(w.state.bc).toHaveLength(0); expect(s.contracts).toBe(0);
    expect(w.state.logs.filter(([l, e]) => l === 'warn' && e === 'gov_progress_identity_unconfirmed')).toHaveLength(1);
    expect(w.state.cursor).toEqual(before);
    w.state.identity = 'match';
    await runGovProgress(w.deps);
    expect(w.state.bc).toHaveLength(1);
  });
  it('a failing identity check counts as unknown', async () => {
    const w = world({ acts: [tab('w1', 1)] });
    w.deps.identity = async () => { throw new Error('profile down'); };
    await runGovProgress(w.deps);
    expect(w.state.bc).toHaveLength(0);
  });
  it('no contracts: the identity is not even asked', async () => {
    const w = world();
    w.deps.contracts = async () => [];
    const id = jest.spyOn(w.deps, 'identity');
    await runGovProgress(w.deps);
    expect(id).not.toHaveBeenCalled();
  });
});
