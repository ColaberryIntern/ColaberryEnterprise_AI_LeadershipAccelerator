const queryMock = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => queryMock(...a) } }));

import {
  recordContactActivity,
  FUTURE_SKEW_TOLERANCE_MS,
  UNMATCHED_SAMPLE_LIMIT,
} from '../explorerContactActivityService';
import type { ContactActivityRowInput } from '../../../schemas/explorerContactActivitySchema';

/**
 * The contact-activity loader, at the unit level.
 *
 * WHAT THIS SUITE CAN AND CANNOT PROVE. The value of this service is in four SQL statements, and
 * a mocked `sequelize.query` cannot tell you whether they are correct Postgres. That is what
 * `explorerContactActivityService.integration.test.ts` is for, against a real database. This
 * file owns the parts that live in TypeScript: the future-timestamp rule, the arithmetic between
 * the two units, the short-circuit, and the shape of what is sent to the database.
 *
 * Asserting on SQL text is used ONLY for the two properties that are load-bearing and cheap to
 * state - the forward-only predicate and the target table - and both are also proved
 * behaviourally in the integration suite. A substring assertion alone is the weak test this repo
 * has been bitten by before; here it is a second line, not the only one.
 */

const NOW = new Date('2026-11-17T21:00:00.000Z');
const row = (id: string, ts: string): ContactActivityRowInput => ({ ghl_contact_id: id, last_connected_call_at: ts });

/**
 * Queue the five results in the order the service asks for them: matched, unmatched, reached,
 * written, enriched.
 *
 * `enriched` is queued LAST because the backfill statement runs last, and the order matters to
 * every assertion below that reads `sqlOf(3)` for the forward-only UPDATE. Adding it ahead of
 * the write would have silently re-aimed eight existing assertions at the wrong statement while
 * they all still passed.
 */
function respond(opts: {
  matched?: string[];
  unmatched?: string[];
  reached?: string[];
  written?: string[];
  enriched?: string[];
}): void {
  const { matched = [], unmatched = [], reached = [], written = [], enriched = [] } = opts;
  queryMock
    .mockResolvedValueOnce(matched.map((ghl_contact_id) => ({ ghl_contact_id })))
    .mockResolvedValueOnce(unmatched.map((ghl_contact_id) => ({ ghl_contact_id })))
    .mockResolvedValueOnce(reached.map((enrollment_id) => ({ enrollment_id })))
    .mockResolvedValueOnce(written.map((enrollment_id) => ({ enrollment_id })))
    .mockResolvedValueOnce(enriched.map((enrollment_id) => ({ enrollment_id })));
}

const sqlOf = (call: number): string => String(queryMock.mock.calls[call][0]);
/**
 * T207: every payload row now also carries `reached`, `call_outcome` and `caller`, explicitly
 * null when the caller did not state them. The assertions below stay `toEqual` rather than
 * relaxing to `toMatchObject`, because pinning the EXACT wire shape is what would catch a
 * fourth field being added by accident.
 */
const payloadOf = (
  call: number,
): Array<{
  ghl_contact_id: string;
  ts: string;
  reached: boolean | null;
  call_outcome: string | null;
  caller: string | null;
}> =>
  JSON.parse((queryMock.mock.calls[call][1] as { replacements: { payload: string } }).replacements.payload);

beforeEach(() => queryMock.mockReset());

describe('a timestamp in the future is never written', () => {
  // A far-future value would suppress that person PERMANENTLY: `last_contacted_at < NOW() - 7
  // days` can never become true again. This is the one input that causes irreversible harm.
  it('refuses a row dated next year and never asks the database about it', async () => {
    const result = await recordContactActivity([row('C1', '2027-05-01T00:00:00Z')], NOW);
    expect(result.rejected_future).toBe(1);
    expect(result.received).toBe(1);
    expect(result.written).toBe(0);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('CONTROL: the same row dated in the PAST does reach the database', async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    const result = await recordContactActivity([row('C1', '2026-11-17T20:00:00Z')], NOW);
    expect(result.rejected_future).toBe(0);
    expect(result.written).toBe(1);
    expect(queryMock).toHaveBeenCalled();
  });

  it('tolerates ordinary clock skew rather than refusing it', async () => {
    const justInside = new Date(NOW.getTime() + FUTURE_SKEW_TOLERANCE_MS - 1000).toISOString();
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    expect((await recordContactActivity([row('C1', justInside)], NOW)).rejected_future).toBe(0);
  });

  it('refuses a timestamp just beyond the skew window', async () => {
    const justOutside = new Date(NOW.getTime() + FUTURE_SKEW_TOLERANCE_MS + 1000).toISOString();
    expect((await recordContactActivity([row('C1', justOutside)], NOW)).rejected_future).toBe(1);
  });

  it('keeps the good rows of a mixed batch and reports the refusals', async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    const result = await recordContactActivity(
      [row('C1', '2026-11-17T20:00:00Z'), row('C2', '2099-01-01T00:00:00Z')],
      NOW,
    );
    expect(result).toMatchObject({ received: 2, rejected_future: 1, written: 1 });
    // Only the usable row crosses to the database.
    expect(payloadOf(0)).toEqual([
      { ghl_contact_id: 'C1', ts: '2026-11-17T20:00:00Z', reached: null, call_outcome: null, caller: null },
    ]);
  });

  it('short-circuits with an honest zero when EVERY row is future dated', async () => {
    const result = await recordContactActivity(
      [row('C1', '2099-01-01T00:00:00Z'), row('C2', '2099-01-02T00:00:00Z')],
      NOW,
    );
    expect(result).toEqual({
      received: 2, matched: 0, unmatched: 0, written: 0, enriched: 0, unchanged: 0,
      rejected_future: 2, unmatched_ghl_contact_ids: [],
    });
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('the two units never mix', () => {
  // The bug this exists to prevent: computing `unchanged` as matched (CONTACT IDS) minus written
  // (PROFILES) goes negative on production's one contact id that is attached to two leads, and a
  // clamp to zero would have made it look plausible.
  it('one contact id that reaches TWO profiles reports 1 matched and 2 written', async () => {
    respond({ matched: ['Cshared'], reached: ['e1', 'e2'], written: ['e1', 'e2'] });
    const result = await recordContactActivity([row('Cshared', '2026-11-17T20:00:00Z')], NOW);
    expect(result.matched).toBe(1);
    expect(result.written).toBe(2);
    expect(result.unchanged).toBe(0);
  });

  it('written + enriched + unchanged always equals the profiles reached', async () => {
    // Three outcomes now, and the sum has to stay exact: if `unchanged` were still derived as
    // reached minus written it would double count every enriched profile, which is the quiet
    // arithmetic failure this asserts against.
    respond({ matched: ['C1', 'C2', 'C3'], reached: ['e1', 'e2', 'e3'], written: ['e2'], enriched: ['e3'] });
    const result = await recordContactActivity(
      [row('C1', '2026-11-10T00:00:00Z'), row('C2', '2026-11-11T00:00:00Z'), row('C3', '2026-11-12T00:00:00Z')],
      NOW,
    );
    expect(result.written + result.enriched + result.unchanged).toBe(3);
    expect(result.written).toBe(1);
    expect(result.enriched).toBe(1);
    expect(result.unchanged).toBe(1);
  });

  it('CONTROL: with nothing enriched the sum is unchanged from before the backfill', async () => {
    respond({ matched: ['C1', 'C2', 'C3'], reached: ['e1', 'e2', 'e3'], written: ['e2'] });
    const result = await recordContactActivity(
      [row('C1', '2026-11-10T00:00:00Z'), row('C2', '2026-11-11T00:00:00Z'), row('C3', '2026-11-12T00:00:00Z')],
      NOW,
    );
    expect(result.enriched).toBe(0);
    expect(result.unchanged).toBe(2);
  });

  it('a full replay reads as everything matched and nothing moved', async () => {
    // This is the signature of a duplicate push, and it must be distinguishable from a quiet
    // day. A quiet day never gets here: an empty `rows` is a 400 at the schema.
    respond({ matched: ['C1', 'C2'], reached: ['e1', 'e2'], written: [] });
    const result = await recordContactActivity(
      [row('C1', '2026-11-10T00:00:00Z'), row('C2', '2026-11-11T00:00:00Z')],
      NOW,
    );
    expect(result).toMatchObject({ received: 2, matched: 2, written: 0, unchanged: 2, unmatched: 0 });
  });
});

describe('unmatched ids come back to the caller', () => {
  it('reports the ids that reached nothing, which is the caller actioning its own misses', async () => {
    respond({ matched: ['C1'], unmatched: ['C2', 'C3'], reached: ['e1'], written: ['e1'] });
    const result = await recordContactActivity(
      [row('C1', '2026-11-10T00:00:00Z'), row('C2', '2026-11-10T00:00:00Z'), row('C3', '2026-11-10T00:00:00Z')],
      NOW,
    );
    expect(result.unmatched).toBe(2);
    expect(result.unmatched_ghl_contact_ids).toEqual(['C2', 'C3']);
  });

  it(`caps the returned list at ${UNMATCHED_SAMPLE_LIMIT} while the COUNT stays true`, async () => {
    const many = Array.from({ length: UNMATCHED_SAMPLE_LIMIT + 50 }, (_, i) => `C${i}`);
    respond({ unmatched: many });
    const result = await recordContactActivity(many.map((id) => row(id, '2026-11-10T00:00:00Z')), NOW);
    expect(result.unmatched).toBe(UNMATCHED_SAMPLE_LIMIT + 50);
    expect(result.unmatched_ghl_contact_ids).toHaveLength(UNMATCHED_SAMPLE_LIMIT);
  });
});

describe('what is actually sent to the database', () => {
  it('passes ONE json string parameter, not a bound array', async () => {
    // Sequelize's array replacement expands to a Postgres array literal, which combined with
    // `= ANY(:x)` has already crash-looped production in this repo. Every statement here takes a
    // single `payload` string instead.
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([row('C1', '2026-11-10T00:00:00Z')], NOW);
    // Six: the five counted statements plus the pause write, which runs last.
    expect(queryMock).toHaveBeenCalledTimes(6);
    for (let call = 0; call < 6; call += 1) {
      const replacements = (queryMock.mock.calls[call][1] as { replacements: Record<string, unknown> }).replacements;
      expect(Object.keys(replacements)).toEqual(['payload']);
      expect(typeof replacements.payload).toBe('string');
      expect(sqlOf(call)).toContain('jsonb_to_recordset');
    }
  });

  it('the UPDATE is forward-only and targets the LEARNER-side column', async () => {
    // Two separate claims, both load-bearing:
    //  - the guard that makes a replay a no-op and stops a stale file dragging a timestamp back;
    //  - the table, because `leads.last_contacted_at` is a real column the suppression ignores,
    //    so writing there would succeed and change nothing.
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([row('C1', '2026-11-10T00:00:00Z')], NOW);
    const update = sqlOf(3);
    expect(update).toContain('UPDATE explorer_journey_profiles');
    expect(update).toContain('p.last_contacted_at IS NULL OR p.last_contacted_at < t.ts');
    expect(update).not.toMatch(/UPDATE\s+leads/);
  });

  it('sends every usable row, preserving the caller\'s timestamps verbatim', async () => {
    respond({ matched: ['C1', 'C2'], reached: ['e1', 'e2'], written: ['e1'] });
    await recordContactActivity(
      [row('C1', '2026-11-10T08:30:00Z'), row('C2', '2026-11-11T15:04:00-06:00')],
      NOW,
    );
    expect(payloadOf(0)).toEqual([
      { ghl_contact_id: 'C1', ts: '2026-11-10T08:30:00Z', reached: null, call_outcome: null, caller: null },
      { ghl_contact_id: 'C2', ts: '2026-11-11T15:04:00-06:00', reached: null, call_outcome: null, caller: null },
    ]);
  });
});

/**
 * T207. The three call fields Kes pushes back from GoHighLevel.
 *
 * These assert the SQL text for the properties that are load-bearing and cheap to state
 * exactly, in the same spirit as the forward-only predicate above: the companion fields must
 * ride with the winning row rather than be aggregated separately, and the row ordering must be
 * total so the same input cannot produce different stored values on different runs.
 */
describe('the call fields ride with the timestamp', () => {
  const callRow = (
    id: string,
    ts: string,
    extra: Partial<ContactActivityRowInput> = {},
  ): ContactActivityRowInput => ({ ghl_contact_id: id, last_connected_call_at: ts, ...extra });

  it('passes the stated fields through to the database verbatim', async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity(
      [callRow('C1', '2026-11-17T20:00:00Z', { reached: true, call_outcome: 'enrolled', caller: 'taiwo' })],
      NOW,
    );
    expect(payloadOf(0)).toEqual([
      {
        ghl_contact_id: 'C1',
        ts: '2026-11-17T20:00:00Z',
        reached: true,
        call_outcome: 'enrolled',
        caller: 'taiwo',
      },
    ]);
  });

  it('sends an explicit null for a field the caller omitted, so every row has one shape', async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([callRow('C1', '2026-11-17T20:00:00Z', { caller: 'rose' })], NOW);
    expect(payloadOf(0)).toEqual([
      { ghl_contact_id: 'C1', ts: '2026-11-17T20:00:00Z', reached: null, call_outcome: null, caller: 'rose' },
    ]);
  });

  it('distinguishes reached:false from an omitted reached, which are not the same answer', async () => {
    // false means "a person tried and did not get through". null means "nobody told us".
    // Collapsing them would make a voicemail indistinguishable from an unreported call.
    respond({ matched: ['C1', 'C2'], reached: ['e1', 'e2'], written: ['e1'] });
    await recordContactActivity(
      [callRow('C1', '2026-11-17T20:00:00Z', { reached: false }), callRow('C2', '2026-11-17T20:00:00Z')],
      NOW,
    );
    const payload = payloadOf(0);
    expect(payload[0].reached).toBe(false);
    expect(payload[1].reached).toBeNull();
  });

  it('writes the three columns in the SAME statement as the timestamp', async () => {
    // The guarantee: the four values always describe one call. Written separately they could
    // drift, and a stored outcome would start describing a different call than the stored time.
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([callRow('C1', '2026-11-17T20:00:00Z', { caller: 'cora_ai' })], NOW);
    const update = sqlOf(3);
    expect(update).toMatch(/SET\s+last_contacted_at\s*=/i);
    expect(update).toMatch(/last_call_reached\s*=/i);
    expect(update).toMatch(/last_call_outcome\s*=/i);
    expect(update).toMatch(/last_call_caller\s*=/i);
  });

  it('takes the companion fields from the NEWEST row rather than aggregating them apart', async () => {
    // The bug this forbids: MAX(ts) with MAX(call_outcome) would pair the newest call's time
    // with an alphabetically chosen outcome from a different call, which reads as plausible.
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([callRow('C1', '2026-11-17T20:00:00Z')], NOW);
    const update = sqlOf(3);
    expect(update).toMatch(/DISTINCT ON \(p\.enrollment_id\)/i);
    expect(update).not.toMatch(/MAX\(\s*i\.call_outcome/i);
    expect(update).not.toMatch(/MAX\(\s*i\.caller/i);
  });

  it('orders the tie-break totally, so identical timestamps cannot write different values', async () => {
    // Idempotency is this service's core property. Without a total order Postgres may pick
    // either of two rows sharing a timestamp, and the same push would store different values
    // on different runs.
    //
    // This assertion is scoped to the ORDER BY clause ON PURPOSE. The first version simply
    // checked that `i.ghl_contact_id` appeared somewhere in the statement, and it survived a
    // mutation that deleted the tie-break entirely - because that same string also appears in
    // the JOIN two lines above. A substring assertion over a whole SQL statement proves almost
    // nothing; it has to be aimed at the clause that carries the property.
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity([callRow('C1', '2026-11-17T20:00:00Z')], NOW);
    const update = sqlOf(3);

    // Slice to the UPDATE keyword, not to the first ')': the ordering contains
    // `(i.call_outcome IS NULL)`, so cutting at the first paren drops the tie-break and the
    // assertion fails against correct code. The clause runs until the CTE closes.
    const orderBy = update.slice(update.search(/ORDER BY/i));
    const clause = orderBy.slice(0, orderBy.search(/\bUPDATE\b/i));

    expect(clause).toMatch(/i\.ts DESC/i);
    // The final key must be the contact id: it is the one value guaranteed to differ between
    // two otherwise identical rows, so it is what makes the order total rather than merely
    // longer.
    expect(clause).toMatch(/i\.ghl_contact_id/i);
    expect(clause.indexOf('ghl_contact_id')).toBeGreaterThan(clause.search(/i\.ts DESC/i));
  });

  it('keeps the forward-only predicate, so the fields cannot move backwards either', async () => {
    // The fields travel with the timestamp, so the same guard that stops a stale timestamp
    // also stops a stale outcome overwriting a newer one.
    respond({ matched: ['C1'], reached: ['e1'], written: [] });
    await recordContactActivity([callRow('C1', '2026-11-10T08:00:00Z', { call_outcome: 'no_answer' })], NOW);
    expect(sqlOf(3)).toMatch(/last_contacted_at IS NULL OR p\.last_contacted_at < t\.ts/i);
  });

  it('still reports a replay as written:0, with the call fields present', async () => {
    // A replay carrying the fields is still a replay: nothing moved forward, so nothing is
    // written, and `unchanged` accounts for every profile the batch reached.
    respond({ matched: ['C1'], reached: ['e1'], written: [] });
    const result = await recordContactActivity(
      [callRow('C1', '2026-11-17T20:00:00Z', { reached: true, call_outcome: 'reached', caller: 'rose' })],
      NOW,
    );
    expect(result).toMatchObject({ received: 1, matched: 1, written: 0, unchanged: 1 });
  });

  it('refuses a future-dated row even when it carries call fields', async () => {
    // The future guard runs before the database sees anything, and the call fields must not
    // give a bad clock a way past it.
    const result = await recordContactActivity(
      [callRow('C1', '2099-01-01T00:00:00Z', { reached: true, call_outcome: 'enrolled', caller: 'rose' })],
      NOW,
    );
    expect(result).toMatchObject({ received: 1, rejected_future: 1, written: 0, matched: 0 });
    expect(queryMock).not.toHaveBeenCalled();
  });
});

/**
 * The backfill, which fills a call field that is empty at a timestamp already stored.
 *
 * Every SQL assertion here is SCOPED TO A CLAUSE rather than run over the whole statement, for
 * the reason recorded above the tie-break test: a substring search across a long statement will
 * happily find the string it wants in a JOIN two lines away and survive a mutation that deleted
 * the property entirely.
 *
 * What a mocked database can prove is the shape of the statement and the arithmetic around it.
 * Whether Postgres actually leaves a populated column alone is the integration suite's job.
 */
describe('the backfill fills empty fields without moving anything', () => {
  const callRow = (
    id: string,
    ts: string,
    extra: Partial<ContactActivityRowInput> = {},
  ): ContactActivityRowInput => ({ ghl_contact_id: id, last_connected_call_at: ts, ...extra });

  /** The SET list of the backfill statement, which is where "never overwrite" has to be true. */
  const backfillSetClause = (): string => {
    const sql = sqlOf(4);
    const fromSet = sql.slice(sql.search(/\bSET\b/));
    return fromSet.slice(0, fromSet.search(/FROM targets/));
  };

  beforeEach(async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: [], enriched: ['e1'] });
    await recordContactActivity(
      [callRow('C1', '2026-11-17T20:27:00Z', { reached: true, caller: 'rose' })],
      NOW,
    );
  });

  it('is a fifth statement, run after the forward-only write', () => {
    // Six in all: the pause write follows it (see "the pause write" below).
    expect(queryMock).toHaveBeenCalledTimes(6);
    expect(sqlOf(4)).toMatch(/UPDATE explorer_journey_profiles/);
    // The write above it is still the forward-only one, so nothing has been re-aimed.
    expect(sqlOf(3)).toMatch(/last_contacted_at IS NULL OR p\.last_contacted_at < t\.ts/i);
  });

  it('writes each field through COALESCE, so a stored value is never overwritten', () => {
    const set = backfillSetClause();
    expect(set).toMatch(/last_call_reached\s*=\s*COALESCE\(p\.last_call_reached,\s*t\.reached\)/i);
    expect(set).toMatch(/last_call_outcome\s*=\s*COALESCE\(p\.last_call_outcome,\s*t\.call_outcome\)/i);
    expect(set).toMatch(/last_call_caller\s*=\s*COALESCE\(p\.last_call_caller,\s*t\.caller\)/i);
    // The mutation this forbids: dropping COALESCE and assigning t's value directly, which
    // would let a later push flip an outcome somebody already recorded.
    expect(set).not.toMatch(/last_call_reached\s*=\s*t\.reached/i);
    expect(set).not.toMatch(/last_call_outcome\s*=\s*t\.call_outcome/i);
    expect(set).not.toMatch(/last_call_caller\s*=\s*t\.caller/i);
  });

  it('never touches last_contacted_at, so no suppression can move', () => {
    // The whole safety case of this statement. If the timestamp were in the SET list, a
    // backfill could drag somebody out of or into the seven-day window.
    expect(backfillSetClause()).not.toMatch(/last_contacted_at/i);
  });

  it('applies only at an EQUAL timestamp, never an older or newer one', () => {
    const sql = sqlOf(4);
    const where = sql.slice(sql.search(/\bWHERE\b/));
    expect(where).toMatch(/p\.last_contacted_at\s*=\s*t\.ts/i);
    // Not the forward-only predicate: that is the other statement's job, and having both here
    // would make this one write at a newer timestamp too, duplicating the write above.
    expect(where).not.toMatch(/p\.last_contacted_at\s*<\s*t\.ts/i);
    expect(where).not.toMatch(/p\.last_contacted_at IS NULL/i);
  });

  it('requires one column to actually gain a value, so a replay counts zero', () => {
    const sql = sqlOf(4);
    const where = sql.slice(sql.search(/\bWHERE\b/));
    expect(where).toMatch(/p\.last_call_reached IS NULL AND t\.reached IS NOT NULL/i);
    expect(where).toMatch(/p\.last_call_outcome IS NULL AND t\.call_outcome IS NOT NULL/i);
    expect(where).toMatch(/p\.last_call_caller\s* IS NULL AND t\.caller IS NOT NULL/i);
  });

  it('picks the winning row with the SAME clause as the forward-only write', () => {
    // Load-bearing: the two statements must agree about which row wins, or the timestamp of one
    // call could be paired with the caller of another. Sharing the constant is what guarantees
    // it; this asserts the guarantee rather than trusting it.
    const targetsOf = (call: number): string => {
      const sql = sqlOf(call);
      return sql.slice(sql.search(/WITH incoming/), sql.search(/UPDATE explorer_journey_profiles/));
    };
    expect(targetsOf(4)).toBe(targetsOf(3));
    expect(targetsOf(4)).toMatch(/DISTINCT ON \(p\.enrollment_id\)/i);
  });

  it('reports the backfill as enriched, never as written', async () => {
    // Kes's exact case on 2026-11-29: the same calls re-sent with fields we did not hold. The
    // timestamps did not move, so `written` must stay 0, and the old code's answer of
    // `11 unchanged, 0 written` is no longer the whole story.
    queryMock.mockReset();
    respond({ matched: ['C1'], reached: ['e1'], written: [], enriched: ['e1'] });
    const result = await recordContactActivity(
      [callRow('C1', '2026-11-17T20:27:00Z', { reached: true, call_outcome: 'reached', caller: 'rose' })],
      NOW,
    );
    expect(result).toMatchObject({ matched: 1, written: 0, enriched: 1, unchanged: 0 });
  });

  it('a second identical push reports nothing at all, which is idempotency', async () => {
    // Nothing left empty, so the guard excludes every row: written 0, enriched 0, and the
    // profile accounted for as unchanged.
    queryMock.mockReset();
    respond({ matched: ['C1'], reached: ['e1'], written: [], enriched: [] });
    const result = await recordContactActivity(
      [callRow('C1', '2026-11-17T20:27:00Z', { reached: true, call_outcome: 'reached', caller: 'rose' })],
      NOW,
    );
    expect(result).toMatchObject({ matched: 1, written: 0, enriched: 0, unchanged: 1 });
  });
});

/**
 * The pause write (Kes, 2026-11-29): only a reached call by Rose or Taiwo pauses outreach.
 *
 * Behaviour is proved against real Postgres in the integration suite. This block pins the two
 * properties a mocked query can see: the statement targets its OWN column forward-only, and
 * Cora is not in the list of pausing callers. The response is unchanged, so `written` keeps
 * meaning exactly what Kes's push already reads.
 */
describe('the pause write', () => {
  beforeEach(async () => {
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    await recordContactActivity(
      [{ ghl_contact_id: 'C1', last_connected_call_at: '2026-11-17T20:00:00Z', reached: true, caller: 'rose' }],
      NOW,
    );
  });

  it('is the sixth statement and moves last_human_reached_at forward only', () => {
    const sql = sqlOf(5);
    expect(sql).toMatch(/SET last_human_reached_at = h\.ts/);
    expect(sql).toMatch(/last_human_reached_at IS NULL OR p\.last_human_reached_at < h\.ts/);
    // It never touches the timestamp the other statements own.
    expect(sql).not.toMatch(/SET last_contacted_at/);
  });

  it('pauses on rose and taiwo, and never names cora_ai', () => {
    const sql = sqlOf(5);
    expect(sql).toMatch(/i\.reached IS TRUE AND i\.caller IN \('rose', 'taiwo'\)/);
    expect(sql).not.toContain('cora_ai');
  });

  it('leaves the response shape alone', async () => {
    queryMock.mockReset();
    respond({ matched: ['C1'], reached: ['e1'], written: ['e1'] });
    const result = await recordContactActivity(
      [{ ghl_contact_id: 'C1', last_connected_call_at: '2026-11-17T20:00:00Z', caller: 'cora_ai' }],
      NOW,
    );
    expect(Object.keys(result).sort()).toEqual(
      ['enriched', 'matched', 'received', 'rejected_future', 'unchanged', 'unmatched', 'unmatched_ghl_contact_ids', 'written'],
    );
  });
});
