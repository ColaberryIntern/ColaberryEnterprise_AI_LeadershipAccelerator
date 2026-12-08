/**
 * A connected account, from the Brands page to the job. With LinkedIn switched ON for this
 * process (the env is set before the registry loads), a scheduled post must carry the brand's
 * account onto its job, the confirmation must name that account, and a brand with no account
 * must be told so at the moment it matters - before scheduling, with the fix.
 */

process.env.LIVE_CONNECTORS = 'linkedin_member';

jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('../../publishing/__tests__/fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from '../../publishing/__tests__/fakeModels';
import { generateItemVariants, validateItem } from '../composerService';
import { publishNow, saveDraft, schedule, sendForApproval } from '../composerActionService';
import { decideApproval } from '../contentApprovalService';
import { buildItemConfirmation } from '../composerConfirmationService';
import { LIVE_CONNECTORS } from '../../publishing/providerCapabilities';
import { resolveAccountFor } from '../../marketing/channelAccountResolver';

const models = mockedModels as unknown as FakeModelSet;
const AUTHOR = { adminId: 'a-sohail', email: 'sohail@colaberry.com' };
const REVIEWER = { adminId: 'a-ali', email: 'ali@colaberry.com' };
const WHEN = new Date('2026-11-03T15:00:00Z');

async function approvedLinkedInPost(beforeReview: (brandId: string) => Promise<unknown> = async () => undefined): Promise<{ itemId: string; brandId: string }> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'Post', canonical_body: 'Join us Thursday.', content_type: 'text', status: 'draft', revision: 1 });
  await generateItemVariants(item.id, ['linkedin_member', 'x'], AUTHOR);
  expect((await validateItem(item.id)).ok).toBe(true);
  await beforeReview(brand.id);
  await sendForApproval(item.id, AUTHOR);
  await decideApproval(item.id, 'approved', REVIEWER);
  return { itemId: item.id, brandId: brand.id };
}

function connect(brandId: string, over: Record<string, unknown> = {}) {
  return models.ChannelAccount.create({
    tenant_id: 't-1', brand_id: brandId, owner_member_id: null, provider: 'linkedin_member', provider_account_id: 'abc123',
    display_name: 'Sohail Khan', handle: null, status: 'connected', connected_at: new Date('2026-09-15T20:00:00Z'), ...over,
  });
}

beforeEach(() => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

it('this process has LinkedIn switched ON from the environment', () => {
  expect([...LIVE_CONNECTORS]).toEqual(['linkedin_member']);
});

describe('with an account connected', () => {
  it('the confirmation names it, and scheduling puts it on the LinkedIn job (X is handoff: no account, no complaint)', async () => {
    const { itemId, brandId } = await approvedLinkedInPost((id) => connect(id));
    const acct = (await models.ChannelAccount.findAll({ where: { brand_id: brandId } }))[0];

    const conf = await buildItemConfirmation(itemId);
    const li = conf.accounts.find((a) => a.provider === 'linkedin_member')!;
    expect(li.mode).toBe('direct');
    expect(li.account).toEqual({ id: acct.id, provider: 'linkedin_member', displayName: 'Sohail Khan', handle: null, status: 'connected' });
    expect(conf.accounts.find((a) => a.provider === 'x')!.account).toBeNull();
    expect(conf.readiness.canSchedule).toBe(false); // no time set yet
    expect(conf.readiness.reasons).not.toEqual(expect.arrayContaining([expect.stringMatching(/Connect a/)]));

    const r = await schedule(itemId, WHEN, new Date('2026-11-01T12:00:00Z'));
    const jobs = await models.PublishingJob.findAll({ where: { content_item_id: itemId } });
    expect(r.jobs).toHaveLength(2);
    expect(jobs.find((j) => j.provider === 'linkedin_member')!.channel_account_id).toBe(acct.id);
    expect(jobs.find((j) => j.provider === 'x')!.channel_account_id).toBeNull();
  });

  it('the newest connected account wins; revoked and needs_reconnect ones are skipped', async () => {
    const { brandId } = await approvedLinkedInPost();
    const older = await connect(brandId, { connected_at: new Date('2026-09-01T00:00:00Z'), display_name: 'Old' });
    await connect(brandId, { connected_at: new Date('2026-09-20T00:00:00Z'), display_name: 'Revoked', status: 'revoked', revoked_at: new Date() });
    await connect(brandId, { connected_at: new Date('2026-09-21T00:00:00Z'), display_name: 'Stale', status: 'needs_reconnect' });
    expect((await resolveAccountFor('t-1', brandId, 'linkedin_member'))!.id).toBe(older.id);
    const newer = await connect(brandId, { connected_at: new Date('2026-09-25T00:00:00Z'), display_name: 'New' });
    expect((await resolveAccountFor('t-1', brandId, 'linkedin_member'))!.id).toBe(newer.id);
  });
});

describe('with NO account connected', () => {
  it('the confirmation says so with the fix and will not offer to publish; scheduling is refused with the same fix and creates no job', async () => {
    const { itemId } = await approvedLinkedInPost();

    const conf = await buildItemConfirmation(itemId);
    expect(conf.accounts.find((a) => a.provider === 'linkedin_member')!.account).toBeNull();
    expect(conf.readiness.canPublishNow).toBe(false);
    expect(conf.readiness.reasons).toContain('Connect a LinkedIn (personal profile) account for this brand before publishing.');

    await expect(schedule(itemId, WHEN, new Date('2026-11-01T12:00:00Z'))).rejects.toMatchObject({
      status: 409, errorClass: 'NoConnectedAccount',
      message: expect.stringMatching(/LinkedIn \(personal profile\) publishes directly from a connected account, and this brand has none\. Connect one on the Brands page/),
    });
    expect(await models.PublishingJob.findAll({ where: { content_item_id: itemId } })).toHaveLength(0);
    // And the item is exactly as it was: still approved, no time set - not a half-scheduled post.
    const item = (await models.ContentItem.findByPk(itemId))!;
    expect(item.status).toBe('approved');
    expect(item.scheduled_for).toBeNull();
  });

  it('an account connected to a DIFFERENT brand does not count', async () => {
    const { itemId } = await approvedLinkedInPost();
    const other = await models.Brand.create({ tenant_id: 't-1', slug: 'other', name: 'Other', status: 'active', timezone: 'America/Chicago' });
    await connect(other.id);
    expect((await buildItemConfirmation(itemId)).accounts.find((a) => a.provider === 'linkedin_member')!.account).toBeNull();
  });
});

/**
 * The account is part of what a reviewer approves (spec 8.3). Before this, the account was
 * chosen at scheduling, so a post approved for one account could be queued for another.
 */
describe('only the reviewed account can publish', () => {
  const NOW = new Date('2026-11-01T12:00:00Z');

  async function draftPost(): Promise<{ itemId: string; brandId: string }> {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'Post', canonical_body: 'Join us Thursday.', content_type: 'text', status: 'draft', revision: 1 });
    await generateItemVariants(item.id, ['linkedin_member', 'x'], AUTHOR);
    expect((await validateItem(item.id)).ok).toBe(true);
    return { itemId: item.id, brandId: brand.id };
  }

  /** What connectAccount does: the old account is revoked and a different one takes over. */
  async function switchAccount(brandId: string, old: { update: (p: Record<string, unknown>) => Promise<unknown> }) {
    await old.update({ status: 'revoked', revoked_at: new Date() });
    return connect(brandId, { provider_account_id: 'other-person', display_name: 'Someone Else', connected_at: new Date('2026-10-20T00:00:00Z') });
  }

  const jobsFor = (itemId: string) => models.PublishingJob.findAll({ where: { content_item_id: itemId } });

  it('approve, switch accounts, schedule: refused, with no job and no status change', async () => {
    const { itemId, brandId } = await draftPost();
    const first = await connect(brandId);
    await sendForApproval(itemId, AUTHOR);
    await decideApproval(itemId, 'approved', REVIEWER);
    await switchAccount(brandId, first as any);

    const conf = await buildItemConfirmation(itemId);
    expect(conf.readiness.canPublishNow).toBe(false);
    expect(conf.readiness.reasons).toEqual(expect.arrayContaining([expect.stringMatching(/account was not the one reviewed/)]));

    await expect(schedule(itemId, WHEN, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'AccountNotReviewed' });
    await expect(publishNow(itemId, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'AccountNotReviewed' });
    expect(await jobsFor(itemId)).toHaveLength(0);
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('approved');
  });

  it('approved with no account, then one is connected: refused until it is reviewed', async () => {
    const { itemId, brandId } = await approvedLinkedInPost();
    await connect(brandId);
    await expect(schedule(itemId, WHEN, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'AccountNotReviewed' });
    expect(await jobsFor(itemId)).toHaveLength(0);
  });

  it('a switch during review blocks approval, but the reviewer can still ask for changes', async () => {
    const { itemId, brandId } = await draftPost();
    const first = await connect(brandId);
    await sendForApproval(itemId, AUTHOR);
    await switchAccount(brandId, first as any);

    await expect(decideApproval(itemId, 'approved', REVIEWER)).rejects.toMatchObject({ status: 409, errorClass: 'AccountNotReviewed' });
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: itemId } }))!.status).toBe('pending');
    await decideApproval(itemId, 'changes_requested', REVIEWER);
    expect((await models.ContentItem.findByPk(itemId))!.status).toBe('changes_requested');
  });

  it('the way out works: back to draft, send again, approve, schedule on the new account', async () => {
    const { itemId, brandId } = await draftPost();
    const first = await connect(brandId);
    await sendForApproval(itemId, AUTHOR);
    await decideApproval(itemId, 'approved', REVIEWER);
    const revisionBefore = (await models.ContentItem.findByPk(itemId))!.revision;
    const second = await switchAccount(brandId, first as any);

    await saveDraft(itemId);
    await sendForApproval(itemId, AUTHOR);
    // A different account is a new revision, so a request made for the old one cannot be approved.
    expect((await models.ContentItem.findByPk(itemId))!.revision).toBe(revisionBefore + 1);
    await decideApproval(itemId, 'approved', REVIEWER);
    await schedule(itemId, WHEN, NOW);
    expect((await jobsFor(itemId)).find((j) => j.provider === 'linkedin_member')!.channel_account_id).toBe(second.id);
  });

  it('a handoff network never blocks on an unreviewed account, and never puts one on its job', async () => {
    const { itemId, brandId } = await draftPost();
    await connect(brandId);
    await sendForApproval(itemId, AUTHOR);
    await decideApproval(itemId, 'approved', REVIEWER);
    await connect(brandId, { provider: 'x', provider_account_id: 'x-1', display_name: 'X account' });
    await schedule(itemId, WHEN, NOW);
    expect((await jobsFor(itemId)).find((j) => j.provider === 'x')!.channel_account_id).toBeNull();
  });

  it('sending again with the same account changes nothing', async () => {
    const { itemId, brandId } = await draftPost();
    await connect(brandId);
    await sendForApproval(itemId, AUTHOR);
    const before = (await models.ContentItem.findByPk(itemId))!.revision;
    await saveDraft(itemId);
    await sendForApproval(itemId, AUTHOR);
    expect((await models.ContentItem.findByPk(itemId))!.revision).toBe(before);
  });
});
