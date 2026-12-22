/**
 * BE7.1: the text the approver sees is the text that posts. The whole path is real (edit, approve, schedule, the
 * publishing worker, DryRunAdapter); only persistence is the in-memory fake. The first version of BE7.1 passed every
 * queue test while the worker still posted the old LinkedIn copy, because no test looked at what was sent. These do.
 */
jest.mock('../queueLock', () => require('./fixtures/inProcessSlotLock'));
jest.mock('../../../models', () => {
  const { makeFakeModelSet, fakeModel } = require('../../publishing/__tests__/fakeModels');
  const { SLOT_DEFAULTS } = require('./fixtures/slotDefaults');
  return { ...makeFakeModelSet(), ContentPlanSlot: fakeModel('ContentPlanSlot', 'cpslot', SLOT_DEFAULTS) };
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => ({ isKillSwitchActive: jest.fn(async () => false), isKillSwitchActiveStrict: jest.fn(async () => false) }));
// The AI talent review (BE7.6) has its own suite (brandTalentReview.test.ts); here it reads every draft as clear.
jest.mock('../../brandContent/talentReview', () => ({ ...jest.requireActual('../../brandContent/talentReview'), talentRefusal: jest.fn(async () => null) }));

import * as mockedModels from '../../../models';
import { resetAll } from '../../publishing/__tests__/fakeModels';
import { DryRunAdapter } from '../../publishing/dryRunAdapter';
import { runDueJobs } from '../../publishing/publishingWorker';
import { editItemVariant } from '../../content/composerService';
import { runComposerAction } from '../../content/composerActionService';
import { decideApproval } from '../../content/contentApprovalService';
import { makeBrandQueueFixture, type BrandQueueFixture, type QueueModels } from './fixtures/brandQueueFixture';
import { approveSlot, editSlot } from '../approvalQueue';

const models = mockedModels as unknown as QueueModels;
const ALI = { adminId: '7865c726-ea85-4ed3-bbd7-8413e334ecad', email: 'ali@colaberry.com' };
const NOW = new Date('2026-12-11T14:00:00Z');
const MON_AM = new Date('2026-12-14T13:45:00Z');
const LINK = 'https://enterprise.colaberry.ai/r/ABCD2345';
const TEXT = 'The build took an hour.';

let fx: BrandQueueFixture;
let brandId: string;

beforeEach(async () => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  fx = await makeBrandQueueFixture(models, ALI, 'linkedin_member');
  brandId = fx.brandId;
  await models.ChannelAccount.create({ tenant_id: 't-1', brand_id: brandId, provider: 'linkedin_member', display_name: 'Ali on LinkedIn', status: 'connected' });
});
afterEach(() => { jest.restoreAllMocks(); });

/** An engine draft in Monday's slot. */
async function draft(body: string, metadata: Record<string, unknown> = { hasOffer: false, draft: {} }) {
  const p = await fx.post(body);
  await models.ContentItem.update({ metadata }, { where: { id: p } });
  return { p, s: await fx.slot(MON_AM, p) };
}
const rev = (p: string) => fx.revision(p);
const variant = (p: string) => models.ContentVariant.rows.find((v) => v.content_item_id === p)!;

/** Runs the worker just after the slot's time and returns the texts it sent. */
async function postedBy(): Promise<string[]> {
  const at = new Date(MON_AM.getTime() + 30_000);
  const adapter = new DryRunAdapter('linkedin_member', () => at);
  await runDueJobs({ now: () => at, killSwitch: async () => false, adapterFor: () => adapter, workerId: 'w-be71', random: () => 0.5 });
  const { assemblePostText } = await import('../../publishing/postText');
  return adapter.calls.map((c) => assemblePostText(c.payload));
}

it('a link edited out on the page does not post: the saved text is what the worker sends', async () => {
  const { p, s } = await draft(`${TEXT} ${LINK}`);
  await editSlot(brandId, s, await rev(p), TEXT, ALI);
  await approveSlot(brandId, s, await rev(p), ALI, NOW);
  expect(await postedBy()).toEqual([TEXT]);
});

it('saving also replaces copy edited in the composer and drops a link attached there', async () => {
  const { p, s } = await draft(TEXT);
  await editItemVariant(p, 'linkedin_member', 'Older words.', ALI);
  await models.ContentVariant.update({ link_url: LINK }, { where: { content_item_id: p } });
  await editSlot(brandId, s, await rev(p), 'New words.', ALI);
  expect(variant(p)).toMatchObject({ body: 'New words.', is_manually_edited: false, link_url: null });
  await approveSlot(brandId, s, await rev(p), ALI, NOW);
  expect(await postedBy()).toEqual(['New words.']);
});

it('an attached link that is in the saved text stays attached and posts once', async () => {
  const { p, s } = await draft(TEXT, { hasOffer: true, draft: { link: { url: LINK } } });
  await models.ContentVariant.update({ link_url: LINK }, { where: { content_item_id: p } });
  await editSlot(brandId, s, await rev(p), `${TEXT}\n\n${LINK}`, ALI);
  expect(variant(p).link_url).toBe(LINK);
  await approveSlot(brandId, s, await rev(p), ALI, NOW);
  expect(await postedBy()).toEqual([`${TEXT}\n\n${LINK}`]);
});

it('copy that differs from the text shown is refused with nothing written; Save with no change settles it', async () => {
  const { p, s } = await draft(TEXT);
  await editItemVariant(p, 'linkedin_member', 'Words the page does not show.', ALI);
  await expect(approveSlot(brandId, s, await rev(p), ALI, NOW, { allowLink: true })).rejects.toMatchObject({ status: 409, errorClass: 'TextMismatch' });
  expect(models.ContentApprovalRequest.rows).toHaveLength(0);
  expect(models.PublishingJob.rows).toHaveLength(0);

  await editSlot(brandId, s, await rev(p), TEXT, ALI);
  await approveSlot(brandId, s, await rev(p), ALI, NOW);
  expect(await postedBy()).toEqual([TEXT]);
});

it('a link attached in the composer that the page does not show is refused', async () => {
  const { p, s } = await draft(TEXT);
  await models.ContentVariant.update({ link_url: LINK }, { where: { content_item_id: p } });
  await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ errorClass: 'TextMismatch' });
});

it.each([
  ['a link only in the LinkedIn copy', { body: `${TEXT} ${LINK}` }, 'LinkPlacement'],
  ['a link only attached to the LinkedIn copy', { link_url: LINK }, 'LinkPlacement'],
  ['a YouTube link only in the LinkedIn copy', { body: `${TEXT} https://youtu.be/abc12345678` }, 'CrossPostRule'],
])('the composer cannot approve %s', async (_name, patch, errorClass) => {
  const { p } = await draft(TEXT);
  await runComposerAction(p, 'send_for_approval', ALI, null);
  await models.ContentVariant.update(patch, { where: { content_item_id: p } });
  await expect(decideApproval(p, 'approved', ALI, null, NOW)).rejects.toMatchObject({ errorClass });
});

it('a post written by hand keeps its own LinkedIn copy when approved in the composer', async () => {
  const { p } = await draft(TEXT, {});
  await editItemVariant(p, 'linkedin_member', 'Tailored for LinkedIn.', ALI);
  await runComposerAction(p, 'send_for_approval', ALI, null);
  expect((await decideApproval(p, 'approved', ALI, null, NOW)).item.status).toBe('approved');
});

describe('BE7.4 BREAK: one queue action at a time per slot (queueLock.ts)', () => {
  it('an edit made at an old revision is refused with 409 and the newer text stays', async () => {
    const { p, s } = await draft(TEXT);
    const seen = await rev(p);
    await editSlot(brandId, s, seen, 'First save.', ALI);
    await expect(editSlot(brandId, s, seen, 'Second save from an old screen.', ALI)).rejects.toMatchObject({ status: 409, errorClass: 'StaleRevision' });
    expect(variant(p).body).toBe('First save.');
  });

  it('two saves at the same revision at once: one wins, the other gets 409, and the winner is what posts', async () => {
    const { p, s } = await draft(TEXT);
    const seen = await rev(p);
    const results = await Promise.allSettled([editSlot(brandId, s, seen, 'Save A.', ALI), editSlot(brandId, s, seen, 'Save B.', ALI)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(lost.reason).toMatchObject({ status: 409, errorClass: 'StaleRevision' });
    const won = results[0].status === 'fulfilled' ? 'Save A.' : 'Save B.';
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    expect(await postedBy()).toEqual([won]);
  });

  it('a double click on approve reviews and schedules once; the second click finds it done', async () => {
    const { talentRefusal } = jest.requireMock('../../brandContent/talentReview') as { talentRefusal: jest.Mock };
    talentRefusal.mockClear();
    const { p, s } = await draft(TEXT);
    const seen = await rev(p);
    const [a, b] = await Promise.all([approveSlot(brandId, s, seen, ALI, NOW), approveSlot(brandId, s, seen, ALI, NOW)]);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    expect(talentRefusal).toHaveBeenCalledTimes(1);
    expect(models.PublishingJob.rows.filter((j) => j.content_item_id === p)).toHaveLength(1);
  });
});
