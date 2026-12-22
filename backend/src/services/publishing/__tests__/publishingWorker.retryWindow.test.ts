/**
 * BE7.7 (Ali, 2026-12-15): "no late auto-retry of a failed post: retry near the planned time only."
 *
 * The BREAK list, each with its HARDEN:
 *   - a brand slot's post whose next retry would land past the slot's retry window dead-letters instead
 *     (`retry window closed`), never scheduling a late send;
 *   - a retry that comes due past the window (the worker was down) is dead-lettered WITHOUT being sent;
 *   - a retry inside the window still runs and can still succeed;
 *   - a first attempt is never stopped by the window;
 *   - a post on no brand slot keeps the usual backoff (deadline null);
 *   - a deadline lookup that throws sends nothing and takes a bounded retry (BE7.4: it used to strand the claimed job);
 *   - the boundary: due exactly at the deadline goes out, a millisecond later does not;
 *   - a 429 takes the window like a 5xx; a 401 is permanent, never retried.
 */

jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('./fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from './fakeModels';
import { DryRunAdapter } from '../dryRunAdapter';
import { runDueJobs } from '../publishingWorker';
import { ProviderPublishError, type SocialProviderAdapter } from '../socialProviderAdapter';
import type { ProviderKey } from '../providerCapabilities';
import { BRAND_RETRY_WINDOW_MS, brandRetryDeadline } from '../../content/brandSlotGuard';

const models = mockedModels as unknown as FakeModelSet;
const SLOT = new Date('2026-12-14T13:45:00Z'); // Monday 7:45 AM Central
const OCC = SLOT.toISOString();
const DEADLINE = new Date(SLOT.getTime() + BRAND_RETRY_WINDOW_MS);
const at = (minutes: number) => new Date(SLOT.getTime() + minutes * 60_000);

beforeEach(() => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

async function seed(maxAttempts = 10): Promise<string> {
  const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b-1', title: 'Post', canonical_body: 'Hello world', content_type: 'text', status: 'scheduled', human_approved: true, revision: 1, scheduled_for: SLOT });
  const v = await models.ContentVariant.create({ content_item_id: item.id, provider: 'x', body: 'Hello from x' });
  await models.PublishingJob.create({
    tenant_id: 't-1', brand_id: 'b-1', content_item_id: item.id, content_variant_id: v.id, provider: 'x',
    publish_at: SLOT, scheduled_occurrence: OCC, content_revision: 1, idempotency_key: `${item.id}:${v.id}:1:${OCC}`, max_attempts: maxAttempts,
  });
  return item.id;
}

const onSlot = async () => DEADLINE;
const noSlot = async () => null;
const factory = (x: SocialProviderAdapter) => (_p: ProviderKey) => x;
const tick = (x: SocialProviderAdapter, now: Date, retryDeadline: (id: string) => Promise<Date | null>, random = () => 0.5) =>
  runDueJobs({ now: () => now, killSwitch: async () => false, adapterFor: factory(x), workerId: 'w', random, retryDeadline });
const transient = () => new ProviderPublishError('502 Bad Gateway', false, 'upstream', 502);
const job = () => models.PublishingJob.rows[0];
const events = () => models.PlatformDeliveryEvent.rows.map((e) => e.event_type);

describe('BE7.7 a brand slot\'s post is retried near its time only', () => {
  it('a retry that would land past the window dead-letters instead, and the item reads publish_failed', async () => {
    const itemId = await seed();
    const x = new DryRunAdapter('x', () => at(25));
    await job().update({ attempts: 4, next_retry_at: at(25), state: 'retrying' }); // 5th attempt: backoff 16 min
    x.failNextPublishWith(transient());
    const r = await tick(x, at(25), onSlot, () => 0); // 8 min at the jitter floor: 25 + 8 > 30
    expect(r).toMatchObject({ deadLettered: 1, retried: 0 });
    expect(job()).toMatchObject({ state: 'dead_lettered', attempts: 5, next_retry_at: null, last_error_class: 'upstream' });
    expect(job().dead_letter_reason).toBe('retry window closed: upstream');
    expect(events()).toContain('publish_retry_window_closed');
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('publish_failed');
    // Nothing is due later: no late send.
    expect((await tick(x, at(6 * 60), onSlot)).claimed).toBe(0);
  });

  it('a retry inside the window is scheduled as before and can still succeed', async () => {
    const itemId = await seed();
    const x = new DryRunAdapter('x', () => SLOT);
    x.failNextPublishWith(transient());
    expect((await tick(x, SLOT, onSlot, () => 0)).retried).toBe(1); // 30 s later, well inside
    expect(job().state).toBe('retrying');
    const r = await tick(x, at(1), onSlot);
    expect(r.published).toBe(1);
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('published');
  });

  it('a retry that comes due after the window (worker down) is dead-lettered WITHOUT being sent', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => at(3 * 60));
    await job().update({ attempts: 1, state: 'retrying', next_retry_at: at(1), last_error: '502 Bad Gateway', last_error_class: 'upstream' });
    const r = await tick(x, at(3 * 60), onSlot); // back three hours later
    expect(r.deadLettered).toBe(1);
    expect(x.calls).toHaveLength(0);
    expect(job()).toMatchObject({ state: 'dead_lettered', attempts: 1, dead_letter_reason: 'retry window closed: upstream' });
    expect(events()).toEqual(['publish_retry_window_closed']);
  });

  it('a first attempt is never stopped by the window, even when it runs late', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => at(45));
    const r = await tick(x, at(45), onSlot);
    expect(r.published).toBe(1);
  });

  it('a post on no brand slot keeps the usual backoff (6-hour cap untouched)', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => at(25));
    await job().update({ attempts: 4, next_retry_at: at(25), state: 'retrying' });
    x.failNextPublishWith(transient());
    const r = await tick(x, at(25), noSlot, () => 0);
    expect(r.retried).toBe(1);
    expect(new Date(job().next_retry_at).getTime()).toBe(at(25).getTime() + 8 * 60_000);
  });

  it('a deadline lookup that throws sends nothing and never strands the job: it takes a bounded retry', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => SLOT);
    const r = await tick(x, SLOT, async () => { throw new Error('db down'); });
    expect(r).toMatchObject({ retried: 1, published: 0 });
    expect(x.calls).toHaveLength(0);
    expect(job()).toMatchObject({ state: 'retrying', attempts: 1, last_error_class: 'RetryDeadlineUnavailable', claimed_by: null });
  });

  it('when the lookup keeps failing the job dead-letters after its attempts, so the item reads publish_failed', async () => {
    const itemId = await seed(2);
    const x = new DryRunAdapter('x', () => SLOT);
    const down = async (): Promise<Date | null> => { throw new Error('db down'); };
    expect((await tick(x, SLOT, down)).retried).toBe(1);
    expect((await tick(x, at(60), down)).deadLettered).toBe(1);
    expect(x.calls).toHaveLength(0);
    expect(job()).toMatchObject({ state: 'dead_lettered', last_error_class: 'RetryDeadlineUnavailable' });
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('publish_failed');
  });

  it('a retry due exactly at the deadline still goes out; one millisecond later it does not', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => DEADLINE);
    await job().update({ attempts: 1, state: 'retrying', next_retry_at: DEADLINE, last_error_class: 'upstream' });
    expect((await tick(x, DEADLINE, onSlot)).published).toBe(1);
    resetAll(models);
    await seed();
    const late = new Date(DEADLINE.getTime() + 1);
    const y = new DryRunAdapter('x', () => late);
    await job().update({ attempts: 1, state: 'retrying', next_retry_at: late, last_error_class: 'upstream' });
    expect((await tick(y, late, onSlot)).deadLettered).toBe(1);
    expect(y.calls).toHaveLength(0);
  });

  it('a LinkedIn-style 429 takes the same window as a 5xx: past the window it dead-letters, never a late send', async () => {
    await seed();
    const x = new DryRunAdapter('x', () => at(25));
    await job().update({ attempts: 4, next_retry_at: at(25), state: 'retrying' });
    x.failNextPublishWith(new ProviderPublishError('429 Too Many Requests', false, 'rate_limited', 429));
    const r = await tick(x, at(25), onSlot, () => 0);
    expect(r.deadLettered).toBe(1);
    expect(job().dead_letter_reason).toBe('retry window closed: rate_limited');
    expect((await tick(x, at(6 * 60), onSlot)).claimed).toBe(0);
  });

  it('a LinkedIn-style 401 is permanent: no retry at all, and the item reads publish_failed for the "Did not post" email', async () => {
    const itemId = await seed();
    const x = new DryRunAdapter('x', () => SLOT);
    x.failNextPublishWith(new ProviderPublishError('401 Unauthorized', true, 'auth_expired', 401));
    const r = await tick(x, SLOT, onSlot);
    expect(r).toMatchObject({ failed: 1, retried: 0 });
    expect(job()).toMatchObject({ state: 'failed', next_retry_at: null });
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('publish_failed');
  });
});

describe('brandRetryDeadline', () => {
  it('is the slot\'s time plus the window, the earliest slot when there are two, and null with no slot', async () => {
    expect(await brandRetryDeadline('i', async () => [{ state: 'scheduled', scheduled_for: SLOT }])).toEqual(DEADLINE);
    expect(await brandRetryDeadline('i', async () => [{ state: 'scheduled', scheduled_for: at(60) }, { state: 'scheduled', scheduled_for: OCC }])).toEqual(DEADLINE);
    expect(await brandRetryDeadline('i', async () => [])).toBeNull();
  });

  it('the default worker reads the slot table: a post on a slot gets the deadline, one on none does not', async () => {
    const itemId = await seed();
    await models.ContentPlanSlot.create({ brand_id: 'b-1', slot_key: 'am', scheduled_for: SLOT, state: 'scheduled', content_item_id: itemId });
    expect(await brandRetryDeadline(itemId)).toEqual(DEADLINE);
    expect(await brandRetryDeadline('other')).toBeNull();
  });

  it('the worker uses it by default: a late retry of a slot\'s post is stopped with no deadline injected', async () => {
    const itemId = await seed();
    await models.ContentPlanSlot.create({ brand_id: 'b-1', slot_key: 'am', scheduled_for: SLOT, state: 'scheduled', content_item_id: itemId });
    await job().update({ attempts: 1, state: 'retrying', next_retry_at: at(1), last_error_class: 'upstream' });
    const x = new DryRunAdapter('x', () => at(60));
    const r = await runDueJobs({ now: () => at(60), killSwitch: async () => false, adapterFor: factory(x), workerId: 'w', random: () => 0.5 });
    expect(r.deadLettered).toBe(1);
    expect(x.calls).toHaveLength(0);
  });
});
