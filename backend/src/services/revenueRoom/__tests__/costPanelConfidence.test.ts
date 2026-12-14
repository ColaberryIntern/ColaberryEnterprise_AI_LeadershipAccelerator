/**
 * R28 - an override carries its own confidence, and you may only vouch for a number you entered.
 *
 * WHY THIS SUITE EXISTS. On 2026-12-07 five real India salaries were entered into the cost
 * panel through its own write path. Every one of them still displayed as `estimate`, because
 * `cost_panel_people` had no confidence column: the seed's label survived the correction that
 * disproved it. The panel therefore understated its own evidence to the one reader it was
 * built for, in the direction nobody checks for.
 *
 * The fix is small. The risk it introduces is not: a label that anyone may set to `measured`
 * makes the panel look more certain than the business is. So the write rule is tested in BOTH
 * directions - that a real correction can be marked measured, and that a bare relabel of the
 * seeded guess is refused with a reason that names itself.
 */
import { QueryTypes } from 'sequelize';

const query = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));

const exists = jest.fn();
jest.mock('../../revenueFlow/tableExists', () => ({ tableExists: (...a: unknown[]) => exists(...a) }));

import {
  ConfidenceNotVouchable,
  getPeople,
  setPerson,
} from '../costPanelService';
import { SEED_PEOPLE } from '../costInputsSeed';

/** A real roster id, so the unknown-person guard is never what a test is accidentally proving. */
const ID = SEED_PEOPLE[0].id;
const ACTOR = 'ali@colaberry.com';

/** The shape getPeople's SELECT returns. */
const row = (over: Record<string, unknown> = {}) => ({
  person_id: ID, amount: 1200, unit: 'mo', region: 'India',
  full_time: true, active: true, confidence: 'measured',
  updated_by: ACTOR, updated_at: '2026-12-07T19:00:00',
  ...over,
});

/** The last SQL statement and its replacements. */
const lastCall = () => {
  const c = query.mock.calls[query.mock.calls.length - 1];
  return { sql: String(c[0]), opts: c[1] as { replacements?: Record<string, unknown> } };
};

beforeEach(() => {
  query.mockReset();
  exists.mockReset();
  exists.mockResolvedValue(true);
});

describe('getPeople merges a stored confidence', () => {
  it('lets a correction say it is measured, which is the whole point of the column', async () => {
    query.mockResolvedValueOnce([row({ confidence: 'measured' })]);
    const { people } = await getPeople();
    expect(people.find((p) => p.id === ID)?.confidence).toBe('measured');
  });

  it('can also move a figure the other way, to unknown', async () => {
    query.mockResolvedValueOnce([row({ confidence: 'unknown' })]);
    const { people } = await getPeople();
    expect(people.find((p) => p.id === ID)?.confidence).toBe('unknown');
  });

  it('keeps the seed confidence when the override has none, so an old row is not relabelled', async () => {
    const seeded = SEED_PEOPLE[0].confidence;
    query.mockResolvedValueOnce([row({ confidence: null })]);
    const { people } = await getPeople();
    expect(people.find((p) => p.id === ID)?.confidence).toBe(seeded);
  });

  it('REFUSES a label edited straight into the database, rather than drawing it', async () => {
    const seeded = SEED_PEOPLE[0].confidence;
    query.mockResolvedValueOnce([row({ confidence: 'definitely-correct' })]);
    const { people } = await getPeople();
    expect(people.find((p) => p.id === ID)?.confidence).toBe(seeded);
  });

  it('asks for the confidence column, or the merge above can never fire', async () => {
    query.mockResolvedValueOnce([]);
    await getPeople();
    expect(lastCall().sql).toContain('confidence');
  });

  it('still answers when the table has not been created yet', async () => {
    exists.mockResolvedValue(false);
    const { people, audit } = await getPeople();
    expect(audit).toEqual([]);
    expect(people).toHaveLength(SEED_PEOPLE.length);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('setPerson stores a confidence alongside an amount', () => {
  it('accepts amount and confidence together, and persists both', async () => {
    query.mockResolvedValue([]);
    await expect(setPerson(ID, { amount: 1200, unit: 'mo', confidence: 'measured' }, ACTOR))
      .resolves.toBe(true);
    const { sql, opts } = lastCall();
    expect(sql).toContain('confidence');
    expect(opts.replacements).toMatchObject({ amount: 1200, confidence: 'measured' });
  });

  it('writes NULL confidence when the caller did not send one, so COALESCE keeps the old label', async () => {
    query.mockResolvedValue([]);
    await setPerson(ID, { amount: 1200 }, ACTOR);
    expect(lastCall().opts.replacements).toMatchObject({ confidence: null });
    expect(lastCall().sql).toContain('COALESCE(EXCLUDED.confidence, cost_panel_people.confidence)');
  });

  it('records who vouched for it, because a promoted figure must be answerable to a person', async () => {
    query.mockResolvedValue([]);
    await setPerson(ID, { amount: 1200, confidence: 'measured' }, ACTOR);
    expect(lastCall().opts.replacements).toMatchObject({ actor: ACTOR });
    expect(lastCall().sql).toContain('updated_by');
  });

  it('allows a confidence-only patch once this table already holds an amount', async () => {
    query.mockResolvedValueOnce([{ amount: 1200 }]); // hasStoredAmount
    query.mockResolvedValueOnce([]); // the upsert
    await expect(setPerson(ID, { confidence: 'measured' }, ACTOR)).resolves.toBe(true);
    expect(lastCall().opts.replacements).toMatchObject({ confidence: 'measured', amount: null });
  });
});

describe('setPerson refuses what it cannot vouch for', () => {
  it('REFUSES relabelling the seeded guess as measured, and says why', async () => {
    query.mockResolvedValueOnce([]); // no stored row at all
    await expect(setPerson(ID, { confidence: 'measured' }, ACTOR))
      .rejects.toThrow(ConfidenceNotVouchable);
    expect(query).toHaveBeenCalledTimes(1); // the precondition read, and no write
  });

  it('REFUSES when a row exists but carries no amount, which is the subtle case', async () => {
    query.mockResolvedValueOnce([{ amount: null }]);
    await expect(setPerson(ID, { confidence: 'estimate' }, ACTOR))
      .rejects.toThrow(ConfidenceNotVouchable);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('names itself in the refusal rather than failing as a generic error', async () => {
    query.mockResolvedValueOnce([]);
    await expect(setPerson(ID, { confidence: 'measured' }, ACTOR))
      .rejects.toMatchObject({ name: 'ConfidenceNotVouchable', error_class: 'ValidationError' });
  });

  it('rejects a confidence outside the three the model defines, before any SQL runs', async () => {
    for (const bad of ['solid', 'MEASURED', 'true', '', 'high']) {
      await expect(setPerson(ID, { amount: 10, confidence: bad }, ACTOR)).resolves.toBe(false);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('accepts exactly the three the model defines', async () => {
    query.mockResolvedValue([]);
    for (const ok of ['measured', 'estimate', 'unknown']) {
      await expect(setPerson(ID, { amount: 10, confidence: ok }, ACTOR)).resolves.toBe(true);
    }
  });

  it('refuses an unknown person before it ever consults the confidence rule', async () => {
    await expect(setPerson('nobody-by-that-id', { confidence: 'measured' }, ACTOR))
      .resolves.toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('replaying the same correction', () => {
  it('is idempotent: the second write sends identical SQL and values', async () => {
    query.mockResolvedValue([]);
    const patch = { amount: 1200, unit: 'mo', region: 'India', confidence: 'measured' };

    await setPerson(ID, { ...patch }, ACTOR);
    const first = lastCall();
    query.mockReset();
    query.mockResolvedValue([]);
    await setPerson(ID, { ...patch }, ACTOR);
    const second = lastCall();

    expect(second.sql).toBe(first.sql);
    expect(second.opts.replacements).toEqual(first.opts.replacements);
  });

  it('upserts rather than inserting twice, so a replay cannot duplicate the row', async () => {
    query.mockResolvedValue([]);
    await setPerson(ID, { amount: 1200, confidence: 'measured' }, ACTOR);
    const { sql, opts } = lastCall();
    expect(sql).toContain('ON CONFLICT (person_id) DO UPDATE');
    expect(opts).toMatchObject({ type: QueryTypes.INSERT });
  });

  it('does not mutate the patch it was given', async () => {
    query.mockResolvedValue([]);
    const patch = { amount: 1200, confidence: 'measured' as const };
    const copy = { ...patch };
    await setPerson(ID, patch, ACTOR);
    expect(patch).toEqual(copy);
  });
});
