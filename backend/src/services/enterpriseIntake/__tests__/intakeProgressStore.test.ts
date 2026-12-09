/**
 * EI4b (CC-20261205-sch1): intakeProgressStore. Which intakes the poster scans, the cursor round trip, and that only the
 * poster's own keys are read as handled or counted against its hourly cap (never Post Brief's 'brief:' keys).
 */
import { intakeProgressStore, resetIntakeProgressSchema, INTAKE_CURSOR_DDL, defaultIntakeProgressDeps } from '../intakeProgressStore';
import { INTAKE_BC_EVENTS_DDL } from '../intakeBcEvents';
import { resetIntakeTabActivitySchema } from '../intakeTabActivity';

const ID = '11111111-2222-4333-8444-555555555555';
let calls: Array<[string, Record<string, unknown>]>;
let answers: Array<(sql: string) => unknown[] | undefined>;
const q = jest.fn(async (sql: string, r: Record<string, unknown>) => {
  calls.push([sql, r]);
  for (const a of answers) { const x = a(sql); if (x) return x; }
  return [];
}) as any;
beforeEach(() => { calls = []; answers = []; resetIntakeProgressSchema(); resetIntakeTabActivitySchema(); q.mockClear(); });

describe('intakeProgressStore', () => {
  it('no Basecamp project configured: no intakes, no query', async () => {
    expect(await intakeProgressStore(q, null).intakes(new Date())).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('scans intakes with a list, not signed or lost, with recent tab activity or a demo started', async () => {
    answers.push((s) => (/SELECT DISTINCT intake_id/.test(s) ? [{ intake_id: ID }] : undefined));
    answers.push((s) => (/FROM enterprise_intakes/.test(s) ? [{ id: ID, bc_todolist_id: 9001, understanding_id: 'u-1' }] : undefined));
    const out = await intakeProgressStore(q, '49670056').intakes(new Date('2026-12-09T16:00:00Z'));
    expect(out).toEqual([{ id: ID, bucket: '49670056', listId: '9001', understandingId: 'u-1', company: null, recordUrl: null }]);
    const active = calls.find(([s]) => /SELECT DISTINCT intake_id/.test(s))!;
    expect(active[1]).toEqual({ since: '2026-12-07T16:00:00.000Z' }); // 2 days back
    const [sql, r] = calls.find(([s]) => /FROM enterprise_intakes/.test(s))!;
    expect(sql).toMatch(/bc_todolist_id IS NOT NULL AND signed_at IS NULL AND lost_at IS NULL/);
    expect(sql).toMatch(/demo_started_at IS NOT NULL OR id IN \(:active\)/);
    expect(r).toEqual({ active: [ID] });
  });

  it('EI4b attempt 2: each intake carries its company and its Customer record link (FRONTEND_URL), for the post footer', async () => {
    answers.push((s) => (/FROM enterprise_intakes/.test(s) ? [{ id: ID, bc_todolist_id: 9001, understanding_id: null, company: 'Middlesex Glass' }] : undefined));
    const out = await intakeProgressStore(q, '49670056', 'https://enterprise.colaberry.ai/').intakes(new Date());
    expect(out[0]).toMatchObject({ company: 'Middlesex Glass', recordUrl: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}` });
    expect(calls.find(([s]) => /FROM enterprise_intakes/.test(s))![0]).toMatch(/SELECT id, bc_todolist_id, understanding_id, company FROM enterprise_intakes/);
  });

  it('with no recent activity the query names no empty IN list', async () => {
    await intakeProgressStore(q, '49670056').intakes(new Date());
    const [sql, r] = calls.find(([s]) => /FROM enterprise_intakes/.test(s))!;
    expect(sql).not.toMatch(/IN \(:active\)/);
    expect(r).toEqual({});
  });

  it('cursor: creates both tables once; missing → null; saved as an upsert with unsure as JSON; read back typed', async () => {
    const s = intakeProgressStore(q, '1');
    expect(await s.cursor(ID)).toBeNull();
    await s.saveCursor(ID, { lastActivityAt: '2026-12-09T16:00:00.000Z', lastDigestOn: null, failures: 2, overflow: true, unsure: [] });
    await s.saveCursor(ID, { lastActivityAt: null, lastDigestOn: '2026-12-09', failures: 0, overflow: false, unsure: ['tab:a', "it's"] });
    expect(calls.filter(([x]) => x === INTAKE_CURSOR_DDL)).toHaveLength(1);
    expect(calls.filter(([x]) => x === INTAKE_BC_EVENTS_DDL)).toHaveLength(1);
    const saves = calls.filter(([x]) => /INSERT INTO intake_progress_cursor/.test(x));
    expect(saves[0][0]).toMatch(/ON CONFLICT \(intake_id\) DO UPDATE/);
    expect(saves[0][1]).toMatchObject({ intakeId: ID, fails: 2, overflow: true, unsure: '[]' });
    expect(saves[1][1]).toMatchObject({ at: null, digest: '2026-12-09', unsure: JSON.stringify(['tab:a', "it's"]) });
    answers.push((x) => (/FROM intake_progress_cursor WHERE intake_id = :intakeId/.test(x)
      ? [{ last_activity_at: new Date('2026-12-09T16:00:00Z'), last_digest_on: '2026-12-09', fail_runs: '3', overflow: true, unsure: null }] : undefined));
    expect(await s.cursor(ID)).toEqual({ lastActivityAt: '2026-12-09T16:00:00.000Z', lastDigestOn: '2026-12-09', failures: 3, overflow: true, unsure: [] });
  });

  it("handled keys and the hourly count are the poster's own: Post Brief's brief: keys are never read or counted", async () => {
    const s = intakeProgressStore(q, '1');
    await s.handledKeys(ID);
    await s.recentPosts(ID, '2026-12-09T15:00:00.000Z');
    const [hk] = calls.find(([x]) => /SELECT event_key FROM intake_bc_events/.test(x))!;
    for (const p of ['tab:%', 'cc_ready:%', 'fold:%', 'digest:%', 'f:%']) expect(hk).toContain(`'${p}'`);
    expect(hk).not.toMatch(/brief/);
    const [rp] = calls.find(([x]) => /count\(\*\)/.test(x))!;
    for (const p of ['tab:%', 'cc_ready:%', 'fold:%', 'digest:%']) expect(rp).toContain(`'${p}'`);
    expect(rp).not.toMatch(/'f:%'|brief/);
    expect(rp).toMatch(/posted_at > :since/);
  });

  it('failures: one read for many, missing ones absent; none asked → no query', async () => {
    const s = intakeProgressStore(q, '1');
    expect(await s.failures([])).toEqual(new Map());
    answers.push((x) => (/SELECT intake_id, fail_runs/.test(x) ? [{ intake_id: ID, fail_runs: 3 }] : undefined));
    expect(await s.failures([ID, 'b'])).toEqual(new Map([[ID, 3]]));
  });
});

describe('defaultIntakeProgressDeps', () => {
  it('EI4b attempt 2: FRONTEND_URL becomes each intake\'s Customer record link; unset leaves it out', async () => {
    answers.push((s) => (/FROM enterprise_intakes/.test(s) ? [{ id: ID, bc_todolist_id: 9001, understanding_id: null, company: 'Acme' }] : undefined));
    const [one] = await defaultIntakeProgressDeps({ BASECAMP_ENTERPRISE_INTAKE_PROJECT_ID: '49670056', FRONTEND_URL: ' https://enterprise.colaberry.ai ' } as any, q).intakes();
    expect(one).toMatchObject({ company: 'Acme', recordUrl: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}` });
    answers.push((s) => (/FROM enterprise_intakes/.test(s) ? [{ id: ID, bc_todolist_id: 9001, understanding_id: null, company: 'Acme' }] : undefined));
    const [two] = await defaultIntakeProgressDeps({ BASECAMP_ENTERPRISE_INTAKE_PROJECT_ID: '49670056' } as any, q).intakes();
    expect(two.recordUrl).toBeNull();
  });
  it('INTAKE_PROGRESS_POSTS=off (any case, spaces) disables; anything else enables', () => {
    expect(defaultIntakeProgressDeps({ INTAKE_PROGRESS_POSTS: ' OFF ' } as any).enabled()).toBe(false);
    expect(defaultIntakeProgressDeps({} as any).enabled()).toBe(true);
    expect(defaultIntakeProgressDeps({ INTAKE_PROGRESS_POSTS: 'on' } as any).enabled()).toBe(true);
  });
  it('no understanding: the Command Center is not ready (no call)', async () => {
    expect(await defaultIntakeProgressDeps({} as any).ccReady({ id: ID, bucket: '1', listId: '2', understandingId: null })).toBeNull();
  });
});
