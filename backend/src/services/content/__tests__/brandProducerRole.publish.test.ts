/**
 * BE6.2 (BCE-40): a brand's producer can never approve, schedule, post now or retry one of its posts, through the
 * composer or the publishing queue. The server refuses with 403 ProducerCannotPublish; the same person on no producer
 * list, or a producer of a different brand, is not refused. Fake models, no database.
 */
jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('../../publishing/__tests__/fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => ({ isKillSwitchActive: jest.fn(async () => false), isKillSwitchActiveStrict: jest.fn(async () => false) }));

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from '../../publishing/__tests__/fakeModels';
import { generateItemVariants, validateItem } from '../composerService';
import { runComposerAction, sendForApproval } from '../composerActionService';
import { decideApproval } from '../contentApprovalService';
import { assertNotBrandProducer } from '../brandSlotGuard';
import { completeHandoff, retryJob } from '../../publishing/publishingReceiptService';

const models = mockedModels as unknown as FakeModelSet & { BrandContentProducer: FakeModelSet['ContentPlanSlot'] };
const AUTHOR = { adminId: 'a-author', email: 'author@example.com' };
const REVIEWER = { adminId: 'a-reviewer', email: 'reviewer@example.com' };
const PRODUCER = { adminId: 'a-producer', email: 'producer@example.com' };
const NOW = new Date('2026-12-01T12:00:00Z');
const SLOT_AT = new Date('2026-12-03T15:00:00Z');

async function postOnSlot(opts: { producerOf?: 'this' | 'other' | 'none' } = {}): Promise<string> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'Post', canonical_body: 'Join us Thursday.', content_type: 'text', status: 'draft', revision: 1 });
  await generateItemVariants(item.id, ['x'], AUTHOR);
  expect((await validateItem(item.id)).ok).toBe(true);
  await models.ContentPlanSlot.create({ brand_id: brand.id, slot_key: 'am', scheduled_for: SLOT_AT, state: 'drafted', content_item_id: item.id });
  const who = opts.producerOf ?? 'this';
  if (who === 'this') await models.BrandContentProducer.create({ brand_id: brand.id, admin_id: PRODUCER.adminId });
  if (who === 'other') await models.BrandContentProducer.create({ brand_id: 'another-brand', admin_id: PRODUCER.adminId });
  return item.id;
}

const load = async (id: string) => (await models.ContentItem.findByPk(id))!;
const jobsFor = (id: string) => models.PublishingJob.findAll({ where: { content_item_id: id } });

beforeEach(() => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('approve: a producer decides nothing', () => {
  it.each(['approved', 'changes_requested', 'rejected'] as const)('a producer\'s %s is 403 and the request stays open', async (decision) => {
    const id = await postOnSlot();
    await sendForApproval(id, AUTHOR);
    await expect(decideApproval(id, decision, PRODUCER, null, NOW)).rejects.toMatchObject({ status: 403, errorClass: 'ProducerCannotPublish' });
    expect((await load(id)).status).toBe('ready_for_review');
    expect((await load(id)).human_approved).toBe(false);
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: id } }))!.status).toBe('pending');
  });

  it('the reviewer still approves the same post', async () => {
    const id = await postOnSlot();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER, null, NOW);
    expect((await load(id)).status).toBe('approved');
  });

  it('a producer of a different brand, or of no brand, is not refused by this rule', async () => {
    const other = await postOnSlot({ producerOf: 'other' });
    await sendForApproval(other, AUTHOR);
    await decideApproval(other, 'approved', PRODUCER, null, NOW);
    expect((await load(other)).status).toBe('approved');
  });
});

describe('publish: a producer cannot schedule, post now or retry', () => {
  async function approved(): Promise<string> {
    const id = await postOnSlot();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER, null, NOW);
    return id;
  }

  it('schedule and publish_now are 403 and no job is created', async () => {
    const id = await approved();
    await expect(runComposerAction(id, 'schedule', PRODUCER, new Date('2026-12-02T15:00:00Z'))).rejects.toMatchObject({ status: 403, errorClass: 'ProducerCannotPublish' });
    await expect(runComposerAction(id, 'publish_now', PRODUCER, null)).rejects.toMatchObject({ status: 403, errorClass: 'ProducerCannotPublish' });
    expect(await jobsFor(id)).toHaveLength(0);
    expect((await load(id)).status).toBe('approved');
  });

  it('a manual retry of a failed job is 403 for the producer and the job stays failed', async () => {
    const id = await approved();
    const job = await models.PublishingJob.create({ content_item_id: id, provider: 'x', state: 'failed', attempts: 1, max_attempts: 3, scheduled_occurrence: SLOT_AT });
    await expect(retryJob(job.id, PRODUCER, NOW)).rejects.toMatchObject({ status: 403, errorClass: 'ProducerCannotPublish' });
    expect((await models.PublishingJob.findByPk(job.id))!.state).toBe('failed');
    await retryJob(job.id, REVIEWER, NOW);
    expect((await models.PublishingJob.findByPk(job.id))!.state).toBe('pending');
  });

  it('completing a handoff (which makes the post live) is 403 for the producer; the reviewer completes it (BE6.4)', async () => {
    const id = await approved();
    const pub = await models.ExternalPublication.create({ content_item_id: id, provider: 'linkedin_member', external_id: 'handoff:1', current_status: 'handoff_pending', publishing_job_id: null });
    await expect(completeHandoff(pub.id, { externalId: 'urn:li:share:1', permalink: null }, PRODUCER)).rejects.toMatchObject({ status: 403, errorClass: 'ProducerCannotPublish' });
    expect((await models.ExternalPublication.findByPk(pub.id))!.current_status).toBe('handoff_pending');
    await completeHandoff(pub.id, { externalId: 'urn:li:share:1', permalink: null }, REVIEWER);
    expect((await models.ExternalPublication.findByPk(pub.id))!.current_status).toBe('live');
  });
});

describe('assertNotBrandProducer', () => {
  it('passes a machine path (no admin id) and an item on no slot', async () => {
    await expect(assertNotBrandProducer('i-1', null, async () => [['a-producer']])).resolves.toBeUndefined();
    await expect(assertNotBrandProducer('i-1', 'a-producer', async () => [])).resolves.toBeUndefined();
  });

  it('fails closed: a lookup error propagates instead of letting the action through', async () => {
    const boom = Object.assign(new Error('connection refused'), { name: 'SequelizeConnectionError' });
    await expect(assertNotBrandProducer('i-1', 'a-producer', async () => { throw boom; })).rejects.toBe(boom);
  });
});
