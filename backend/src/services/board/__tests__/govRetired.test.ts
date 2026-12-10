/**
 * GP5.5 (CC-20261205-sch1): the retired filter's behavior around its one read. The chain rule itself (own head only, a
 * sibling entity ignored, superseded no_bid not retired) is proved on real Postgres in govRetired.integration.test.ts.
 */
import { retiredProjectIds, withoutRetired, RETIRED_SQL } from '../govRetired';

const OLMS = 'aaaaaaaa-0000-4000-8000-000000000001', LIVE = 'bbbbbbbb-0000-4000-8000-000000000002', MINE = 'cccccccc-0000-4000-8000-000000000003';
const cards = [{ projectId: OLMS, title: 'Online Learning Management System' }, { projectId: LIVE, title: 'Live one' }, { projectId: MINE.toUpperCase(), title: 'Mine' }];

describe('retiredProjectIds', () => {
  it('reads once for the whole list (deduplicated, lower-cased) and returns the retired set', async () => {
    const read = jest.fn(async () => [OLMS.toUpperCase()]);
    const out = await retiredProjectIds([OLMS, LIVE, OLMS, MINE.toUpperCase()], read, jest.fn());
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith([OLMS, LIVE, MINE]);
    expect([...out]).toEqual([OLMS]);
  });

  it('an empty list makes no read', async () => {
    const read = jest.fn(async () => []);
    expect((await retiredProjectIds([], read, jest.fn())).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('a DB error filters nothing and warns once with gov_retired_read_failed', async () => {
    const warn = jest.fn();
    const out = await retiredProjectIds([OLMS, LIVE], async () => { throw Object.assign(new Error('down'), { name: 'TimeoutError' }); }, warn);
    expect(out.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('gov_retired_read_failed');
  });
});

describe('withoutRetired (the filter every surface uses)', () => {
  it('drops only the retired contract and keeps the rest in order, ids compared case-blind', async () => {
    const out = await withoutRetired(cards, (c) => c.projectId, async () => [OLMS], jest.fn());
    expect(out.map((c) => c.title)).toEqual(['Live one', 'Mine']);
  });

  it('a contract whose own head is bid stays visible even when the reader is asked about it (nothing retired)', async () => {
    const out = await withoutRetired(cards, (c) => c.projectId, async () => [], jest.fn());
    expect(out).toEqual(cards);
  });

  it('a read failure keeps every contract (fail visible, never a vanished live contract)', async () => {
    const warn = jest.fn();
    const out = await withoutRetired(cards, (c) => c.projectId, async () => { throw new Error('db'); }, warn);
    expect(out).toEqual(cards);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('items with no project id are kept and never sent to the reader', async () => {
    const read = jest.fn(async () => [OLMS]);
    const out = await withoutRetired([{ projectId: null as string | null }, { projectId: OLMS }], (c) => c.projectId, read, jest.fn());
    expect(out).toEqual([{ projectId: null }]);
    expect(read).toHaveBeenCalledWith([OLMS]);
  });

  it('idempotent: filtering twice gives the same list', async () => {
    const read = async () => [OLMS];
    const once = await withoutRetired(cards, (c) => c.projectId, read, jest.fn());
    expect(await withoutRetired(once, (c) => c.projectId, read, jest.fn())).toEqual(once);
  });
});

describe('RETIRED_SQL', () => {
  it('joins the head on the SAME bidding entity and opportunity (own chain only) and only counts a no_bid head', () => {
    expect(RETIRED_SQL).toMatch(/h\.bidding_entity = o\.bidding_entity/);
    expect(RETIRED_SQL).toMatch(/h\.canonical_opportunity_id = o\.canonical_opportunity_id/);
    expect(RETIRED_SQL).toMatch(/h\.superseded_by_id IS NULL/);
    expect(RETIRED_SQL).toMatch(/h\.decision = 'no_bid'/);
    expect(RETIRED_SQL).toMatch(/o\.delivery_project_id IN \(:ids\)/);
  });
});
