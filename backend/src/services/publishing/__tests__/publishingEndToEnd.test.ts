/**
 * End to end, dry-run only: compose -> validate -> send for approval -> approve -> schedule
 * -> worker tick -> receipt. Every service on that path is REAL; only persistence is the
 * in-memory fake in ./fakeModels, and the only adapter is DryRunAdapter.
 *
 * Then the two properties the task exists to prove:
 *   - running the worker again publishes nothing twice (idempotent by construction);
 *   - an active kill switch prevents the queued external action - before any claim, and
 *     again if it trips between claiming a job and calling the adapter - and what it held
 *     waits for a person (stop-guard X5): a later tick with the switch off publishes nothing.
 */

jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('./fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from './fakeModels';
import { generateItemVariants, validateItem } from '../../content/composerService';
import { generateItemLinks } from '../../content/composerLinkService';
import { publishNow, schedule, sendForApproval } from '../../content/composerActionService';
import { decideApproval } from '../../content/contentApprovalService';
import { DryRunAdapter } from '../dryRunAdapter';
import { runDueJobs } from '../publishingWorker';
import { retryJob } from '../publishingReceiptService';
import * as launchSafety from '../../launchSafety';
import type { ProviderKey } from '../providerCapabilities';

const models = mockedModels as unknown as FakeModelSet;

const T0 = new Date('2026-11-01T12:00:00Z');
const WHEN = new Date('2026-11-03T15:00:00Z');
const AFTER = new Date('2026-11-03T15:00:30Z');
const AUTHOR = { adminId: 'a-sohail', email: 'sohail@colaberry.com' };
const REVIEWER = { adminId: 'a-ali', email: 'ali@colaberry.com' };

function adapters() {
  const made = new Map<ProviderKey, DryRunAdapter>();
  const factory = (p: ProviderKey) => {
    let a = made.get(p);
    if (!a) { a = new DryRunAdapter(p, () => AFTER); made.set(p, a); }
    return a;
  };
  return { factory, made };
}

async function compose(): Promise<string> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  await models.BrandDomain.create({ brand_id: brand.id, hostname: 'enterprise.colaberry.ai', purpose: 'app' });
  const campaign = await models.Campaign.create({ tenant_id: 't-1', brand_id: brand.id, name: 'Nov Open House', utm_campaign_slug: 'colaberry-awareness-2026-11' });
  const item = await models.ContentItem.create({
    tenant_id: 't-1', brand_id: brand.id, campaign_id: campaign.id, title: 'Free AI class',
    canonical_body: 'Join our free AI class this Thursday at 6pm CT.', content_type: 'text', status: 'draft', revision: 1,
  });
  await generateItemVariants(item.id, ['linkedin_organization', 'x']);
  // Real tracked links through the real service, one per variant. They are minted `draft`
  // and the redirect serves only `active`, so the tick below is what makes them clickable.
  const links = await generateItemLinks(item.id, 'https://enterprise.colaberry.ai/free-class', AUTHOR.adminId);
  expect(models.TrackedLink.rows.every((l) => l.created_by === AUTHOR.adminId)).toBe(true);
  expect(links.map((l) => l.provider).sort()).toEqual(['linkedin_organization', 'x']);
  expect(models.TrackedLink.rows.map((l) => l.status)).toEqual(['draft', 'draft']);
  const v = await validateItem(item.id);
  expect(v.ok).toBe(true);
  return item.id;
}

async function approveAndSchedule(itemId: string): Promise<void> {
  const sent = await sendForApproval(itemId, AUTHOR);
  expect(sent.item.status).toBe('ready_for_review');
  expect(sent.approvalRequestId).not.toBeNull();

  const decided = await decideApproval(itemId, 'approved', REVIEWER, 'Looks good.');
  expect(decided.item.status).toBe('approved');
  expect(decided.item.human_approved).toBe(true);
  expect(models.ContentApprovalEvent.rows.map((e) => e.event_type)).toEqual(['approved']);

  const scheduled = await schedule(itemId, WHEN, T0);
  expect(scheduled.item.status).toBe('scheduled');
  expect(scheduled.jobs.map((j) => j.provider)).toEqual(['linkedin_organization', 'x']);
  expect(scheduled.jobs.every((j) => j.created)).toBe(true);
}

beforeEach(() => { resetAll(models); });

describe('compose -> approval -> scheduled job -> receipt, dry-run adapter only', () => {
  it('produces one receipt per variant, an event trail, and a published item', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);

    // Not due yet: a tick before publish_at does nothing at all.
    const early = await runDueJobs({ now: () => T0, killSwitch: async () => false, adapterFor: adapters().factory, workerId: 'w-1' });
    expect(early).toMatchObject({ halted: false, claimed: 0, published: 0 });
    expect(models.ExternalPublication.rows).toHaveLength(0);
    expect(models.TrackedLink.rows.every((l) => l.status === 'draft')).toBe(true);

    const { factory, made } = adapters();
    const result = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(result).toEqual({ halted: false, haltReason: null, claimed: 2, published: 2, failed: 0, retried: 0, deadLettered: 0, skipped: 0 });

    // The receipts.
    const pubs = models.ExternalPublication.rows;
    expect(pubs).toHaveLength(2);
    expect(pubs.map((p) => p.provider).sort()).toEqual(['linkedin_organization', 'x']);
    for (const p of pubs) {
      expect(p.external_id).toMatch(/^dryrun:/);
      expect(p.current_status).toBe('live');
      expect(p.metadata.mode).toBe('dry_run');
      expect(p.content_item_id).toBe(itemId);
    }

    // The adapter received exactly what the variants said, with the job's idempotency key.
    const li = made.get('linkedin_organization')!;
    expect(li.calls).toHaveLength(1);
    expect(li.calls[0].payload.text).toBe(models.ContentVariant.rows.find((v) => v.provider === 'linkedin_organization')!.body);
    expect(li.calls[0].idempotencyKey).toBe(models.PublishingJob.rows.find((j) => j.provider === 'linkedin_organization')!.idempotency_key);

    // Jobs and item settled.
    expect(models.PublishingJob.rows.map((j) => j.state)).toEqual(['published', 'published']);
    const item = await models.ContentItem.findByPk(itemId);
    expect(item!.status).toBe('published');
    expect(item!.published_at).toEqual(AFTER);

    // The short links went live WITH the posts - each variant's own link, not "all links".
    // Before this the composer's links stayed draft forever and every click was a 410.
    for (const variant of models.ContentVariant.rows) {
      const link = models.TrackedLink.rows.find((l) => l.id === variant.tracked_link_id)!;
      expect(link).toBeDefined();
      expect(link.status).toBe('active');
      expect(link.published_at).toEqual(AFTER);
      expect(link.utm_campaign).toBe('colaberry-awareness-2026-11');
    }

    // The trail: request + response per job, and nothing that looks like a token.
    const events = models.PlatformDeliveryEvent.rows;
    expect(events.filter((e) => e.event_type === 'publish_attempt')).toHaveLength(2);
    expect(events.filter((e) => e.event_type === 'publish_recorded')).toHaveLength(2);
    expect(JSON.stringify(events)).not.toMatch(/token|secret|authorization/i);
  });

  it('a second tick publishes nothing twice', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    const again = await runDueJobs({ now: () => new Date(AFTER.getTime() + 60_000), killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(again).toMatchObject({ claimed: 0, published: 0 });
    expect(models.ExternalPublication.rows).toHaveLength(2);
    expect(made.get('x')!.calls).toHaveLength(1);
  });

  it('a re-run of a job that already produced its external id reconciles to the existing row', async () => {
    // Simulates the ambiguous-timeout case: the adapter DID publish, the job was never marked.
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    const job = models.PublishingJob.rows[0];
    // Pretend the job's success write was lost. The item would then still be `publishing`
    // (reconciliation needs every job settled), so put it there too; a re-run against an
    // item that is already `published` is refused as ItemNotPublishable by design.
    await job.update({ state: 'pending' });
    await (await models.ContentItem.findByPk(itemId))!.update({ status: 'publishing' });
    const r = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-2' });
    expect(r.published).toBe(1);
    expect(models.ExternalPublication.rows).toHaveLength(2); // no third row
    expect(made.get(job.provider as ProviderKey)!.calls).toHaveLength(2); // asked twice, same id both times
    expect(models.PlatformDeliveryEvent.rows.some((e) => e.event_type === 'publish_reconciled_existing')).toBe(true);
    // The re-run did not re-stamp the link: activation happened once, at the first success.
    const variant = models.ContentVariant.rows.find((v) => v.id === job.content_variant_id)!;
    const link = models.TrackedLink.rows.find((l) => l.id === variant.tracked_link_id)!;
    expect(link.status).toBe('active');
    expect(link.published_at).toEqual(AFTER);
  });
});

describe('an active kill switch prevents the queued external action', () => {
  // Stop-guard X5: a held job never resumes by itself. Before R3 these tests asserted the
  // opposite (jobs left `pending`, and "a later tick with the switch off publishes them
  // normally"); that auto-resume is exactly what plan X5 / design rule 4 removed.

  it('before any claim: nothing is claimed or called; the item goes back to approved, its jobs cancelled', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    const r = await runDueJobs({ now: () => AFTER, killSwitch: async () => true, adapterFor: factory, workerId: 'w-1' });
    expect(r).toMatchObject({ halted: true, haltReason: 'kill_switch_active', claimed: 0, published: 0 });
    expect(models.PublishingJob.rows.map((j) => j.state)).toEqual(['cancelled', 'cancelled']);
    expect(models.PublishingJob.rows.every((j) => j.attempts === 0 && j.claimed_by === null && j.last_error == null && j.dead_lettered_at == null)).toBe(true);
    expect(made.size).toBe(0);
    expect(models.ExternalPublication.rows).toHaveLength(0);
    const item = (await models.ContentItem.findByPk(itemId))!;
    expect(item.status).toBe('approved');
    expect(item.human_approved).toBe(true);
    expect(models.PlatformDeliveryEvent.rows.filter((e) => e.event_type === 'kill_switch_hold')).toHaveLength(2);
  });

  it('tripped between the claim and the call: no adapter is invoked, and a later tick with the switch OFF publishes nothing', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    let checks = 0;
    const flipsAfterFirstCheck = async () => { checks += 1; return checks > 1; };
    const r = await runDueJobs({ now: () => AFTER, killSwitch: flipsAfterFirstCheck, adapterFor: factory, workerId: 'w-1' });
    expect(r.halted).toBe(true);
    expect(r.published).toBe(0);
    expect(models.PublishingJob.rows.map((j) => j.state)).toEqual(['cancelled', 'cancelled']);
    expect(models.PublishingJob.rows.every((j) => j.claimed_by === null && j.attempts === 0)).toBe(true);
    expect(made.size).toBe(0);
    // X5: switch off -> nothing held resumes by itself.
    const later = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(later).toMatchObject({ claimed: 0, published: 0 });
    expect(made.size).toBe(0);
    // A person releases it: Publish now mints fresh jobs, and those publish.
    await publishNow(itemId, AFTER);
    const released = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(released.published).toBe(2);
  });

  it('tripped mid-batch: the rest of the due batch (another item) is held too, not left for the next tick', async () => {
    const first = await compose();
    await approveAndSchedule(first);
    // A second scheduled item with one due job, queued after the first item's two.
    const firstItem = (await models.ContentItem.findByPk(first))!;
    const secondItem = await models.ContentItem.create({ tenant_id: 't-1', brand_id: firstItem.brand_id, title: 'Second', canonical_body: 'b', content_type: 'text', status: 'scheduled', revision: 1, human_approved: true });
    const second = secondItem.id;
    const template = models.PublishingJob.rows[0];
    await models.PublishingJob.create({
      tenant_id: 't-1', brand_id: template.brand_id, content_item_id: second, content_variant_id: null, provider: template.provider,
      publish_at: template.publish_at, scheduled_occurrence: template.scheduled_occurrence, content_revision: 1,
      idempotency_key: `${second}:manual`, state: 'pending', attempts: 0, max_attempts: 3, policy_snapshot: {},
    });
    const { factory, made } = adapters();
    let checks = 0;
    const r = await runDueJobs({ now: () => AFTER, killSwitch: async () => { checks += 1; return checks > 1; }, adapterFor: factory, workerId: 'w-1' });
    expect(r.published).toBe(0);
    expect(models.PublishingJob.rows.map((j) => j.state)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    expect((await models.ContentItem.findByPk(second))!.status).toBe('approved');
    const later = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(later.published).toBe(0);
    expect(made.size).toBe(0);
  });

  it('an unreadable switch (the reader throws) halts and holds, the same as on', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    const r = await runDueJobs({ now: () => AFTER, killSwitch: async () => { throw new Error('db down'); }, adapterFor: factory, workerId: 'w-1' });
    expect(r).toMatchObject({ halted: true, claimed: 0, published: 0 });
    expect(made.size).toBe(0);
    expect(models.PublishingJob.rows.every((j) => j.attempts === 0)).toBe(true);
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('approved');
  });

  it('default deps read the strict switch: a settings read error halts (fail closed)', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const { factory, made } = adapters();
    (launchSafety.isKillSwitchActive as jest.Mock).mockRejectedValueOnce(new Error('settings unreadable'));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await runDueJobs({ now: () => AFTER, adapterFor: factory, workerId: 'w-1' });
    errSpy.mockRestore();
    expect(r.halted).toBe(true);
    expect(made.size).toBe(0);
  });

  it('no legal transition (item already publishing): jobs keep their state with a hold marker; only a person\'s Retry releases them', async () => {
    const itemId = await compose();
    await approveAndSchedule(itemId);
    const item = (await models.ContentItem.findByPk(itemId))!;
    await item.update({ status: 'publishing' });
    const { factory, made } = adapters();
    await runDueJobs({ now: () => AFTER, killSwitch: async () => true, adapterFor: factory, workerId: 'w-1' });
    expect(models.PublishingJob.rows.map((j) => j.state)).toEqual(['pending', 'pending']);
    expect(models.PublishingJob.rows.every((j) => j.policy_snapshot.kill_switch_hold === true && j.attempts === 0)).toBe(true);
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('publishing');
    // X5: switch off -> the marked jobs are skipped.
    const later = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(later).toMatchObject({ claimed: 0, published: 0 });
    expect(made.size).toBe(0);
    // A person retries one job: only that one publishes.
    const first = models.PublishingJob.rows[0];
    await retryJob(first.id, REVIEWER);
    expect(first.policy_snapshot.kill_switch_hold).toBeUndefined();
    const released = await runDueJobs({ now: () => AFTER, killSwitch: async () => false, adapterFor: factory, workerId: 'w-1' });
    expect(released.published).toBe(1);
  });
});
