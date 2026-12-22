/**
 * Nothing is scheduled without a reviewer's decision on that content. Each test is a way that
 * was possible: setting the status directly, editing after a failed publish, or relying on
 * the flag left by an earlier approval.
 */

jest.mock('../../../models', () => {
  const { makeFakeModelSet } = require('../../publishing/__tests__/fakeModels');
  return makeFakeModelSet();
});
jest.mock('../../../models/BrandGovernanceRule', () => {
  const models = require('../../../models');
  return { __esModule: true, default: models.BrandGovernanceRule };
});
jest.mock('../../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn(async () => false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
// The AI talent review (BE7.6) has its own suite (brandTalentReview.test.ts); here it reads every draft as clear.
jest.mock('../../brandContent/talentReview', () => ({ ...jest.requireActual('../../brandContent/talentReview'), talentRefusal: jest.fn(async () => null) }));

import * as mockedModels from '../../../models';
import { type FakeModelSet, resetAll } from '../../publishing/__tests__/fakeModels';
import { generateItemVariants, validateItem } from '../composerService';
import { publishNow, saveDraft, schedule, sendForApproval } from '../composerActionService';
import { decideApproval } from '../contentApprovalService';
import { updateItemDraft } from '../composerEdits';
import { transitionContentItem } from '../contentWorkflowService';
import { STATUS_OWNERS } from '../contentWorkflow';

const models = mockedModels as unknown as FakeModelSet;
const AUTHOR = { adminId: 'a-author', email: 'author@example.com' };
const REVIEWER = { adminId: 'a-reviewer', email: 'reviewer@example.com' };
const NOW = new Date('2026-12-01T12:00:00Z');
const WHEN = new Date('2026-12-03T15:00:00Z');

async function draftPost(): Promise<string> {
  const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'Post', canonical_body: 'Join us Thursday.', content_type: 'text', status: 'draft', revision: 1 });
  await generateItemVariants(item.id, ['x'], AUTHOR);
  expect((await validateItem(item.id)).ok).toBe(true);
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

describe('setting the status directly', () => {
  it('cannot approve a post in review: the status and the open request do not change', async () => {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await expect(transitionContentItem(id, 'approved')).rejects.toMatchObject({ status: 409, errorClass: 'StatusHasOwnAction' });
    expect((await load(id)).status).toBe('ready_for_review');
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: id } }))!.status).toBe('pending');
  });

  it.each([
    ['draft', 'ready_for_review'],
    ['ready_for_review', 'approved'],
    ['ready_for_review', 'changes_requested'],
    ['approved', 'scheduled'],
    ['scheduled', 'publishing'],
    ['publishing', 'published'],
    ['publishing', 'publish_failed'],
    ['publishing', 'partially_published'],
  ] as const)('refuses %s -> %s, which is a legal move with its own action', async (from, to) => {
    const id = await draftPost();
    await (await load(id)).update({ status: from });
    await expect(transitionContentItem(id, to)).rejects.toMatchObject({ status: 409, errorClass: 'StatusHasOwnAction' });
    expect((await load(id)).status).toBe(from);
  });

  it('covers every owned status above', () => {
    expect(Object.keys(STATUS_OWNERS).sort()).toEqual([
      'approved', 'changes_requested', 'partially_published', 'publish_failed', 'published', 'publishing', 'ready_for_review', 'scheduled',
    ]);
  });

  it('still allows moves that have no action of their own', async () => {
    const id = await draftPost();
    await (await load(id)).update({ status: 'scheduled' });
    await transitionContentItem(id, 'cancelled');
    await transitionContentItem(id, 'draft');
    await transitionContentItem(id, 'archived');
    expect((await load(id)).status).toBe('archived');
  });
});

describe('scheduling needs a decision, not just a status', () => {
  it('refuses a post already marked approved with no decision', async () => {
    const id = await draftPost();
    await (await load(id)).update({ status: 'approved' });
    await expect(schedule(id, WHEN, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NotApproved' });
    await expect(publishNow(id, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NotApproved' });
    expect(await jobsFor(id)).toHaveLength(0);
    expect((await load(id)).status).toBe('approved');
  });

  it('does not count an earlier approval once the post is sent for review again', async () => {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER);
    await saveDraft(id);
    await updateItemDraft(id, { canonical_body: 'Different copy.' }, AUTHOR);
    await generateItemVariants(id, ['x'], AUTHOR);
    await sendForApproval(id, AUTHOR);
    await (await load(id)).update({ status: 'approved' }); // as the old route allowed
    await expect(schedule(id, WHEN, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NotApproved' });
    expect(await jobsFor(id)).toHaveLength(0);
  });

  it('a normally approved post still schedules', async () => {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER);
    await schedule(id, WHEN, NOW);
    expect(await jobsFor(id)).toHaveLength(1);
    expect((await load(id)).status).toBe('scheduled');
  });
});

describe('after a failed publish', () => {
  async function failedPost(): Promise<string> {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER);
    await schedule(id, WHEN, NOW);
    await (await load(id)).update({ status: 'publish_failed' });
    for (const job of await jobsFor(id)) await job.update({ state: 'failed' });
    return id;
  }

  it('changing the copy cancels the approval and needs a new review', async () => {
    const id = await failedPost();
    await updateItemDraft(id, { canonical_body: 'Copy nobody reviewed.' }, AUTHOR);
    expect(await load(id)).toMatchObject({ status: 'draft', human_approved: false });
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: id } }))!.status).toBe('invalidated');
    await expect(schedule(id, new Date('2026-12-04T15:00:00Z'), NOW)).rejects.toMatchObject({ status: 409 });
    expect(await jobsFor(id)).toHaveLength(1); // only the job that failed
  });

  it('retrying it unchanged needs no new review', async () => {
    const id = await failedPost();
    await schedule(id, new Date('2026-12-04T15:00:00Z'), NOW);
    expect((await load(id)).status).toBe('scheduled');
    expect(await jobsFor(id)).toHaveLength(2);
  });
});

describe('the composer cannot approve a brand slot\'s post back after its cutoff (BE4.5, BCE-22)', () => {
  async function onSlot(state: string, at: Date): Promise<string> {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await models.ContentPlanSlot.create({ brand_id: (await load(id)).brand_id, slot_key: 'k', scheduled_for: at, state, content_item_id: id });
    return id;
  }

  it('approving a missed slot\'s post is refused; the post stays in review with its request open', async () => {
    const id = await onSlot('missed', WHEN);
    await expect(decideApproval(id, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'SlotMissed' });
    expect((await load(id)).status).toBe('ready_for_review');
    expect((await load(id)).human_approved).toBe(false);
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: id } }))!.status).toBe('pending');
  });

  it('approving inside the 30 minutes is refused; one minute earlier it works', async () => {
    const at = new Date(NOW.getTime() + 30 * 60_000);
    const id = await onSlot('drafted', at);
    await expect(decideApproval(id, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ errorClass: 'ApprovalCutoff' });
    await decideApproval(id, 'approved', REVIEWER, null, new Date(NOW.getTime() - 60_000));
    expect((await load(id)).status).toBe('approved');
  });

  it('asking for changes on a missed slot\'s post is still allowed', async () => {
    const id = await onSlot('missed', WHEN);
    await decideApproval(id, 'changes_requested', REVIEWER, 'Tighten it', NOW);
    expect((await load(id)).status).toBe('changes_requested');
  });

  it('an approved post cannot be scheduled again once its slot is missed, and no job is created', async () => {
    const id = await draftPost();
    await sendForApproval(id, AUTHOR);
    await decideApproval(id, 'approved', REVIEWER, null, NOW);
    await models.ContentPlanSlot.create({ brand_id: (await load(id)).brand_id, slot_key: 'k', scheduled_for: WHEN, state: 'missed', content_item_id: id });
    await expect(schedule(id, WHEN, NOW)).rejects.toMatchObject({ errorClass: 'SlotMissed' });
    expect(await jobsFor(id)).toHaveLength(0);
  });
});

describe('a brand video draft is approved only with its business framing (BE5.4, BCE-14)', () => {
  const FIELDS = { business_problem: 'Our team re-keys every intake form by hand.', who_has_it: 'Operations leads at small companies', agent_does: 'reads the form', person_keeps: 'the approval' };
  const FULL = 'Our team re-keys every intake form by hand.\nOperations leads at small companies lose days to it.\nThe agent does: reads the form.\nA person keeps: the approval.\nJoin us Thursday.';
  async function videoDraft(body: string): Promise<string> {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    const item = await models.ContentItem.create({
      tenant_id: 't-1', brand_id: brand.id, title: 'Video post', canonical_body: body, content_type: 'text', status: 'draft', revision: 1,
      metadata: { draft: { video: true, framing: { fields: FIELDS, cta_texts: [] } } },
    });
    await generateItemVariants(item.id, ['x'], AUTHOR);
    await sendForApproval(item.id, AUTHOR);
    return item.id;
  }

  it('a body that lost the split is refused with FramingIncomplete naming it; the request stays open', async () => {
    const id = await videoDraft(FULL.replace('The agent does: reads the form.\n', ''));
    await expect(decideApproval(id, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'FramingIncomplete', message: expect.stringMatching(/missing the split/) });
    expect((await load(id)).status).toBe('ready_for_review');
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: id } }))!.status).toBe('pending');
  });

  it('the complete body is approved; asking for changes on an incomplete one is never refused', async () => {
    const ok = await videoDraft(FULL);
    await decideApproval(ok, 'approved', REVIEWER, null, NOW);
    expect((await load(ok)).status).toBe('approved');
    resetAll(models);
    const bad = await videoDraft(FULL.replace('Join us Thursday.', 'Join us Thursday. Book a call today.'));
    await expect(decideApproval(bad, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ errorClass: 'FramingIncomplete' });
    await decideApproval(bad, 'changes_requested', REVIEWER, 'Keep one next step', NOW);
    expect((await load(bad)).status).toBe('changes_requested');
  });
});

describe('an engine draft follows the cross-post rules (BE6.3, BCE-43 and BCE-44)', () => {
  async function engineDraft(body: string, draft: Record<string, unknown>): Promise<string> {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'split-the-work', name: 'Split the Work', status: 'active', timezone: 'America/Chicago' });
    const item = await models.ContentItem.create({
      tenant_id: 't-1', brand_id: brand.id, title: 'Video post', canonical_body: body, content_type: 'text', status: 'draft', revision: 1,
      metadata: { draft },
    });
    await generateItemVariants(item.id, ['x'], AUTHOR);
    await sendForApproval(item.id, AUTHOR);
    return item.id;
  }

  it('a LinkedIn body with a youtu.be link is refused with CrossPostRule naming the link', async () => {
    const id = await engineDraft('Month end close, rebuilt.\nWatch it: https://youtu.be/abc123', { slot_id: 's-1' });
    await expect(decideApproval(id, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'CrossPostRule', message: expect.stringMatching(/youtu\.be\/abc123/) });
    expect((await load(id)).status).toBe('ready_for_review');
  });

  it('an avatar video without the disclosure is refused naming it; with it, approved', async () => {
    const bad = await engineDraft('Month end close, rebuilt.', { slot_id: 's-1', host: 'avatar', disclosure_line: 'Presented by my AI avatar.' });
    await expect(decideApproval(bad, 'approved', REVIEWER, null, NOW)).rejects.toMatchObject({ errorClass: 'CrossPostRule', message: expect.stringMatching(/Presented by my AI avatar/) });
    resetAll(models);
    const ok = await engineDraft('Month end close, rebuilt.\n\nPresented by my AI avatar.', { slot_id: 's-1', host: 'avatar', disclosure_line: 'Presented by my AI avatar.' });
    await decideApproval(ok, 'approved', REVIEWER, null, NOW);
    expect((await load(ok)).status).toBe('approved');
  });

  it('a post outside the engine (no metadata.draft) is not touched by the rule', async () => {
    const brand = await models.Brand.create({ tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'Talk', canonical_body: 'Watch the talk: https://youtube.com/watch?v=1', content_type: 'text', status: 'draft', revision: 1, metadata: {} });
    await generateItemVariants(item.id, ['x'], AUTHOR);
    await sendForApproval(item.id, AUTHOR);
    await decideApproval(item.id, 'approved', REVIEWER, null, NOW);
    expect((await load(item.id)).status).toBe('approved');
  });
});
