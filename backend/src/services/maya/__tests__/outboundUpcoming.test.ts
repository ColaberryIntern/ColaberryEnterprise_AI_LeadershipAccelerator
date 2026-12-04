import fs from 'fs';
import path from 'path';
import {
  gateRefusalReasons,
  listOutboundUpcoming,
  type UpcomingDeps,
} from '../outboundUpcoming';

/**
 * What is prepared and has not reached the approval queue.
 *
 * The property this file exists to defend is not a shape, it is a CLAIM: the panel must never
 * imply that these rows are on their way to Ali's queue. Measured against production on
 * 2026-12-04, nothing moves them. So the tests pin the age, pin the `promotion` sentence, and
 * pin that this module cannot write.
 */

const NOW = new Date('2026-12-04T18:00:00.000Z');

function deps(over: Partial<UpcomingDeps> = {}): UpcomingDeps {
  return {
    query: jest.fn().mockResolvedValue([]),
    now: () => NOW,
    draftRenderOn: () => false,
    ...over,
  };
}

/** A draft row as the SQL projects it. */
function raw(over: Record<string, unknown> = {}) {
  return {
    id: 'se-1',
    subject: 'Build an MCP server this week',
    to_email: 'learner@example.com',
    status: 'explorer_draft',
    created_at: new Date('2026-12-03T12:00:00.000Z'),
    decision_id: 'd-1',
    decision_date: '2026-12-03',
    gate_issues: null,
    brain_snapshot_present: true,
    ...over,
  };
}

/** Answers the two queries in the order `listOutboundUpcoming` issues them. */
function queryFor(rows: unknown[], days: unknown[] = []) {
  const q = jest.fn();
  q.mockResolvedValueOnce(rows).mockResolvedValueOnce(days);
  return q;
}

describe('listOutboundUpcoming', () => {
  it('CONTROL - it really does return the rows, so the absence assertions below mean something', async () => {
    const res = await listOutboundUpcoming({}, deps({ query: queryFor([raw()]) }));
    expect(res.ready_to_queue).toHaveLength(1);
    expect(res.ready_to_queue[0].subject).toBe('Build an MCP server this week');
    expect(res.totals.ready_to_queue).toBe(1);
  });

  it('splits the two stages by status rather than by position', async () => {
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([
        raw({ id: 'a', status: 'explorer_draft_rejected', gate_issues: ['Subject uses a colon-separated label.'] }),
        raw({ id: 'b', status: 'explorer_draft' }),
      ]),
    }));
    expect(res.ready_to_queue.map((r) => r.id)).toEqual(['b']);
    expect(res.copy_refused.map((r) => r.id)).toEqual(['a']);
    expect(res.copy_refused[0].refusal_reasons).toEqual(['Subject uses a colon-separated label.']);
    expect(res.copy_refused[0].stage).toBe('copy_refused');
  });

  it('masks the address, and never returns a body', async () => {
    const res = await listOutboundUpcoming({}, deps({ query: queryFor([raw()]) }));
    expect(res.ready_to_queue[0].recipient_masked).toBe('l***@example.com');
    expect(JSON.stringify(res)).not.toContain('learner@example.com');
    // Through `unknown`: `UpcomingRow` has no `body`, which is the point being asserted, so a
    // direct cast is the error TypeScript is right to raise.
    expect((res.ready_to_queue[0] as unknown as Record<string, unknown>).body).toBeUndefined();
  });

  /**
   * The measured case that decided this module's design: 29 real drafts are backfills of
   * August decisions, written at the end of October. Calling one of those "upcoming" without
   * its age would be the most misleading thing the console could say.
   */
  it('reports the age in whole days, and the decision date it answers, which can be months earlier', async () => {
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([raw({
        created_at: new Date('2026-10-31T16:08:00.000Z'),
        decision_date: '2026-09-02',
      })]),
    }));
    expect(res.ready_to_queue[0].age_days).toBe(34);
    expect(res.ready_to_queue[0].decision_date).toBe('2026-09-02');
    expect(res.totals.oldest_age_days).toBe(34);
  });

  it('a draft written in the future reads as brand new rather than negatively old', async () => {
    // A skewed host clock or a bad backfill. A negative age would sort it as the newest thing
    // on the screen and make `oldest_age_days` a lie.
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([raw({ created_at: new Date('2026-12-05T18:00:00.000Z') })]),
    }));
    expect(res.ready_to_queue[0].age_days).toBe(0);
  });

  it('says plainly that nothing promotes itself when the nightly render is off', async () => {
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([raw()]),
      draftRenderOn: () => false,
    }));
    expect(res.promotion.automatic).toBe(false);
    expect(res.promotion.explanation).toMatch(/on its own/i);
  });

  it('and says something different, still honest, when it is on', async () => {
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([raw()]),
      draftRenderOn: () => true,
    }));
    expect(res.promotion.automatic).toBe(true);
    // Even switched on, it does not revisit an earlier day, and the sentence has to say so.
    expect(res.promotion.explanation).toMatch(/own day/i);
  });

  it('counts decided-but-never-drafted as a shortfall per day, never as a negative', async () => {
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([], [
        { decision_date: '2026-12-04', decided: 1356, drafted: 7 },
        { decision_date: '2026-12-03', decided: 1334, drafted: 3 },
        // A day whose drafted count somehow exceeds its decided count must contribute 0, not -5.
        { decision_date: '2026-12-02', decided: 10, drafted: 15 },
      ]),
    }));
    expect(res.not_drafted.count).toBe(1349 + 1331);
    expect(res.not_drafted.by_date).toHaveLength(3);
    expect(res.not_drafted.window_days).toBe(7);
  });

  it('with nothing prepared, the oldest age is null rather than 0', async () => {
    // 0 would read as "something was drafted today".
    const res = await listOutboundUpcoming({}, deps({ query: queryFor([], []) }));
    expect(res.totals.oldest_age_days).toBeNull();
    expect(res.ready_to_queue).toEqual([]);
    expect(res.copy_refused).toEqual([]);
  });

  it('clamps limit and window to their ceilings instead of passing an absurd value to the db', async () => {
    const q = queryFor([], []);
    await listOutboundUpcoming({ limit: 9999, windowDays: 9999 }, deps({ query: q }));
    expect(q.mock.calls[0][1]).toMatchObject({ limit: 200 });
    expect(q.mock.calls[1][1]).toMatchObject({ windowDays: 60 });
  });

  it('a passing draft never shows the gate notes a refused one would', async () => {
    // The gate records what it auto-fixed on a PASSING draft too. Printing those beside a
    // refusal would make a fixed nit look like the reason something is stuck.
    const res = await listOutboundUpcoming({}, deps({
      query: queryFor([raw({ status: 'explorer_draft', gate_issues: ['a nit the gate fixed'] })]),
    }));
    expect(res.ready_to_queue[0].refusal_reasons).toEqual([]);
  });
});

describe('gateRefusalReasons', () => {
  it('keeps the strings', () => {
    expect(gateRefusalReasons(['one', 'two'])).toEqual(['one', 'two']);
  });

  it('a malformed blob yields no reasons, which the screen states rather than reading as a pass', () => {
    expect(gateRefusalReasons(null)).toEqual([]);
    expect(gateRefusalReasons('not an array')).toEqual([]);
    expect(gateRefusalReasons({ issues: ['x'] })).toEqual([]);
    expect(gateRefusalReasons([1, null, '', '  ', 'real'])).toEqual(['real']);
  });
});

describe('read-only, and collision-proof against the queue, read from the source', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'outboundUpcoming.ts'), 'utf8');
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');

  it('CONTROL - the stripping is load-bearing, the prose really does discuss what it must not do', () => {
    // Deliberately a phrase that exists ONLY in the commentary. "approval queue" was the first
    // choice and it fails as a control, because the module states it in a real string the screen
    // prints - which is exactly the kind of false negative a control is for.
    expect(SOURCE).toMatch(/misleading screen/);
    expect(code).not.toMatch(/misleading screen/);
  });

  it('issues no write of any kind', () => {
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(code).not.toMatch(/\.create\(|\.update\(|\.destroy\(|\.save\(/);
  });

  it('cannot promote a draft, approve anything, or send', () => {
    expect(code).not.toMatch(/enqueue|approveOutbound|rejectOutbound|deliverOutbound|sendMail/i);
  });

  it('names the two draft statuses positively, so a superseded draft cannot leak in', () => {
    // An exclusion list would silently admit a fourth draft status added later.
    expect(code).toMatch(/EXPLORER_DRAFT_STATUS/);
    expect(code).toMatch(/EXPLORER_DRAFT_REJECTED_STATUS/);
    expect(code).not.toMatch(/EXPLORER_DRAFT_SUPERSEDED_STATUS/);
    expect(code).not.toMatch(/status\s*<>|status\s*!=|NOT IN/i);
  });

  it('uses NOT EXISTS rather than a LEFT JOIN that could multiply a draft into two rows', () => {
    expect(code).toMatch(/NOT EXISTS/);
    expect(code).not.toMatch(/LEFT JOIN/i);
  });

  it('builds the queue join key from the shared prefix constant, not a literal', () => {
    expect(code).toMatch(/EXPLORER_COMPOSER_PREFIX/);
    expect(code).not.toMatch(/'explorer_growth:'/);
  });
});
