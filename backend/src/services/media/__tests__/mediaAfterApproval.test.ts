/**
 * Media is part of what the approver saw (snapshotItem's `media`), so attaching or detaching it on an approved or
 * scheduled post is a RECORDED edit: the approval is invalidated, queued jobs are cancelled and the post returns to
 * draft. Found by the Release 4 pre-deploy audit, pair 7 (both cycles): attachMedia, attachExistingAsset and
 * detachMedia changed ContentItemMedia with only assertWritable, so an approved post published media nobody approved.
 * Real services and a real sharp decode; in-memory fake persistence; no adapter calls.
 */

import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';

const tmpRoot = path.join(os.tmpdir(), `media-after-approval-${process.pid}-${Date.now()}`);
process.env.MEDIA_ROOT = tmpRoot;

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
import { generateItemVariants, validateItem } from '../../content/composerService';
import { schedule, sendForApproval } from '../../content/composerActionService';
import { decideApproval } from '../../content/contentApprovalService';
import * as composerEdits from '../../content/composerEdits';
import { withChangeRecorded } from '../../content/composerEdits';
import { attachExistingAsset, attachMedia, detachMedia } from '../mediaAssetService';
import { assertAltTextEditable, recordAltTextEdit } from '../attachedAssetGuard';

const models = mockedModels as unknown as FakeModelSet;

const T0 = new Date('2026-11-01T12:00:00Z');
const WHEN = new Date('2026-11-03T15:00:00Z');
const AUTHOR = { adminId: 'a-sohail', email: 'sohail@colaberry.com' };
const REVIEWER = { adminId: 'a-ali', email: 'ali@colaberry.com' };
const ALT = 'A green rectangle used as a test image';

const png = () => sharp({ create: { width: 4, height: 3, channels: 3, background: { r: 10, g: 200, b: 10 } } }).png().toBuffer();
const pendingJobs = (itemId: string) => models.PublishingJob.rows.filter((j) => j.content_item_id === itemId && ['pending', 'retrying'].includes(j.state));

async function scheduledPost(): Promise<{ id: string; brandId: string }> {
  const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
  const item = await models.ContentItem.create({
    tenant_id: 't-1', brand_id: brand.id, title: 'AI class', canonical_body: 'Join our AI class this Thursday at 6pm CT.',
    content_type: 'text', status: 'draft', revision: 1,
  });
  await generateItemVariants(item.id, ['x']);
  expect((await validateItem(item.id)).ok).toBe(true);
  await sendForApproval(item.id, AUTHOR);
  await decideApproval(item.id, 'approved', REVIEWER, 'Looks good.');
  expect((await schedule(item.id, WHEN, T0)).item.status).toBe('scheduled');
  return { id: item.id, brandId: brand.id };
}

async function expectBackToDraft(id: string, revision: number): Promise<void> {
  const item = (await models.ContentItem.findByPk(id))!;
  expect(item.status).toBe('draft');
  expect(item.human_approved).toBeFalsy();
  expect(item.revision).toBe(revision + 1);
  expect(pendingJobs(id)).toHaveLength(0);
  // The invalidation names who made the change.
  const inval = models.ContentApprovalEvent.rows.filter((e) => e.content_item_id === id && e.event_type === 'invalidated');
  expect(inval).toHaveLength(1);
  expect(inval[0]).toMatchObject({ actor_admin_id: AUTHOR.adminId, actor_email: AUTHOR.email });
}

beforeAll(async () => { await fs.mkdir(tmpRoot, { recursive: true }); });
afterAll(async () => { await fs.rm(tmpRoot, { recursive: true, force: true }); });
beforeEach(() => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('media changes on an approved, scheduled post', () => {
  it('uploading media withdraws the approval, cancels the jobs and sends the post back to draft', async () => {
    const { id } = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    expect(pendingJobs(id).length).toBeGreaterThan(0);
    await attachMedia({ contentItemId: id, bytes: await png(), claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId, actor: AUTHOR });
    await expectBackToDraft(id, revision);
  });

  it('attaching a library asset withdraws the approval', async () => {
    const { id, brandId } = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, kind: 'image', mime_type: 'image/png', storage_key: 'k', alt_text: ALT });
    await attachExistingAsset({ contentItemId: id, mediaAssetId: asset.id, actor: AUTHOR });
    await expectBackToDraft(id, revision);
  });

  it('detaching media withdraws the approval', async () => {
    const { id, brandId } = await scheduledPost();
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, kind: 'image', mime_type: 'image/png', storage_key: 'k', alt_text: ALT });
    // Attached before approval: the approver saw it.
    await models.ContentItemMedia.create({ content_item_id: id, media_asset_id: asset.id, position: 0 });
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    await detachMedia(id, asset.id, AUTHOR);
    await expectBackToDraft(id, revision);
  });

  it('re-attaching media that is already attached changes nothing: approval, jobs and revision kept', async () => {
    const { id, brandId } = await scheduledPost();
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, kind: 'image', mime_type: 'image/png', storage_key: 'k', alt_text: ALT });
    await models.ContentItemMedia.create({ content_item_id: id, media_asset_id: asset.id, position: 0 });
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    const jobs = pendingJobs(id).length;
    expect((await attachExistingAsset({ contentItemId: id, mediaAssetId: asset.id, actor: AUTHOR })).alreadyAttached).toBe(true);
    const item = (await models.ContentItem.findByPk(id))!;
    expect(item.status).toBe('scheduled');
    expect(item.revision).toBe(revision);
    expect(pendingJobs(id)).toHaveLength(jobs);
  });

  it('detaching media that is not attached is a 404 and changes nothing', async () => {
    const { id } = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    await expect(detachMedia(id, '33333333-3333-4333-8333-333333333333', AUTHOR)).rejects.toMatchObject({ status: 404 });
    const item = (await models.ContentItem.findByPk(id))!;
    expect(item.status).toBe('scheduled');
    expect(item.revision).toBe(revision);
  });
});

describe('withChangeRecorded', () => {
  it('records the edit even when the write fails after changing what the approver saw', async () => {
    const { id, brandId } = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, kind: 'image', mime_type: 'image/png', storage_key: 'k', alt_text: ALT });
    await expect(withChangeRecorded(id, AUTHOR, async () => {
      await models.ContentItemMedia.create({ content_item_id: id, media_asset_id: asset.id, position: 0 });
      throw new Error('connection lost');
    })).rejects.toThrow('connection lost');
    await expectBackToDraft(id, revision);
  });

  it('records nothing when the write changes nothing the approver saw', async () => {
    const { id } = await scheduledPost();
    const revision = (await models.ContentItem.findByPk(id))!.revision;
    await withChangeRecorded(id, AUTHOR, async () => undefined);
    expect((await models.ContentItem.findByPk(id))!.revision).toBe(revision);
  });
});

describe('alt text posts with the file', () => {
  async function assetOn(itemId: string, brandId: string, alt: string | null) {
    const asset = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: brandId, kind: 'image', mime_type: 'image/png', storage_key: 'k', alt_text: alt });
    await models.ContentItemMedia.create({ content_item_id: itemId, media_asset_id: asset.id, position: 0 });
    return asset;
  }

  it('changing the description of a file on a scheduled post is refused', async () => {
    const { id, brandId } = await scheduledPost();
    const asset = await assetOn(id, brandId, ALT);
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  it('changing the description of a file on a post still publishing, with a retry waiting, is refused', async () => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'publishing', revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'x', state: 'retrying', attempts: 1, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  it.each(['approved', 'publish_failed'])('a file on a %s post with no live job is refused (the approval alone holds it)', async (status) => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status, revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    if (status === 'publish_failed') await models.PublishingJob.create({ content_item_id: item.id, provider: 'x', state: 'dead_lettered', attempts: 5, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  // The belt alone: each post status here is NOT refused by the status table (published is 'open', draft is 'record'),
  // so only the live-job check can refuse. Pair 11 cycle 2 found this test had used partially_published, which the
  // table refuses since d7cbef0ba, so dropping pending, claimed or publishing from LIVE_JOB_STATES passed every test.
  it.each(['pending', 'retrying', 'claimed', 'publishing'].flatMap((state) => [[state, 'published'], [state, 'draft']]))('a file on a post with a %s job still to send is refused, even when its status (%s) is not', async (state, status) => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status, revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'x', state, attempts: 1, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  // Pair 10 cycle 2 probe: one channel published, the other dead-lettered; a manual retry would post the new words.
  it('a file on a partly published post whose failed job can still be retried by hand is refused', async () => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'partially_published', revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'x', state: 'published', attempts: 1, content_revision: 2 });
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'y', state: 'dead_lettered', attempts: 5, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  it('a live job refuses even when the post status says it is finished (the belt over the status rule)', async () => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'published', revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'y', state: 'retrying', attempts: 1, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409 });
  });

  async function alsoOn(assetId: string, status: string) {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T2', canonical_body: 'B2', content_type: 'text', status, revision: 5 });
    await models.ContentItemMedia.create({ content_item_id: item.id, media_asset_id: assetId, position: 0 });
    return item;
  }

  it('a live job on the SECOND post carrying the file refuses, not only the first', async () => {
    const first = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'published', revision: 2 });
    const asset = await assetOn(first.id, 'b', ALT);
    const second = await alsoOn(asset.id, 'published');
    await models.PublishingJob.create({ content_item_id: second.id, provider: 'y', state: 'pending', attempts: 0, content_revision: 5 });
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  it('an APPROVED post that is the second one carrying the file refuses the change, not only the first', async () => {
    const first = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 3 });
    const asset = await assetOn(first.id, 'b', ALT);
    await alsoOn(asset.id, 'approved');
    await expect(assertAltTextEditable(asset.id)).rejects.toMatchObject({ status: 409, errorClass: 'AssetOnApprovedPost' });
  });

  it('a description change records an edit on EVERY unapproved post carrying the file', async () => {
    const first = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 3 });
    const asset = await assetOn(first.id, 'b', ALT);
    const second = await alsoOn(asset.id, 'ready_for_review');
    await expect(assertAltTextEditable(asset.id)).resolves.toBeUndefined();
    expect((await recordAltTextEdit(asset.id, AUTHOR)).sort()).toEqual([first.id, second.id].sort());
    expect((await models.ContentItem.findByPk(first.id))!.revision).toBe(4);
    expect((await models.ContentItem.findByPk(second.id))!.revision).toBe(6);
  });

  // Every status, with no jobs: the rule is a total table, written out here independently of the code.
  const EXPECTED_RULE: Record<string, 'record' | 'refuse' | 'open'> = {
    idea: 'record', draft: 'record', ready_for_review: 'record', changes_requested: 'record', validation_failed: 'record',
    approved: 'refuse', scheduled: 'refuse', publishing: 'refuse', publish_failed: 'refuse', partially_published: 'refuse',
    published: 'open', cancelled: 'open', expired: 'open', removed_by_provider: 'open', archived: 'open',
  };
  it.each(Object.entries(EXPECTED_RULE))('a description change on a %s post: %s', async (status, rule) => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status, revision: 3 });
    const asset = await assetOn(item.id, 'b', ALT);
    const guard = assertAltTextEditable(asset.id);
    if (rule === 'refuse') { await expect(guard).rejects.toMatchObject({ status: 409 }); return; }
    await expect(guard).resolves.toBeUndefined();
    expect(await recordAltTextEdit(asset.id, AUTHOR)).toEqual(rule === 'record' ? [item.id] : []);
    expect((await models.ContentItem.findByPk(item.id))!.revision).toBe(rule === 'record' ? 4 : 3);
  });

  it('a file on a post that finished publishing (no job left) may be re-described: what went out is history', async () => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'published', revision: 2 });
    const asset = await assetOn(item.id, 'b', ALT);
    await models.PublishingJob.create({ content_item_id: item.id, provider: 'x', state: 'published', attempts: 1, content_revision: 2 });
    await expect(assertAltTextEditable(asset.id)).resolves.toBeUndefined();
  });

  it('a file on a draft post, or on no post, may be re-described', async () => {
    const draft = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    const onDraft = await assetOn(draft.id, 'b', ALT);
    await expect(assertAltTextEditable(onDraft.id)).resolves.toBeUndefined();
    const loose = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: 'b', kind: 'image', mime_type: 'image/png', storage_key: 'k2', alt_text: ALT });
    await expect(assertAltTextEditable(loose.id)).resolves.toBeUndefined();
  });

  // Pair 8 (cycle 2) probe: the approver reads the description (digest email, queue card), it changes, and they approve.
  async function postInReview(): Promise<{ id: string; brandId: string }> {
    const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'colaberry', name: 'Colaberry', status: 'active', timezone: 'America/Chicago' });
    const item = await models.ContentItem.create({
      tenant_id: 't-1', brand_id: brand.id, title: 'AI class', canonical_body: 'Join our AI class this Thursday at 6pm CT.',
      content_type: 'text', status: 'draft', revision: 1,
    });
    await generateItemVariants(item.id, ['x']);
    expect((await validateItem(item.id)).ok).toBe(true);
    return { id: item.id, brandId: brand.id };
  }

  it('a description changed while a post awaits approval moves its revision, so the old approval is refused', async () => {
    const { id, brandId } = await postInReview();
    const asset = await assetOn(id, brandId, ALT);
    await sendForApproval(id, AUTHOR);
    const seen = (await models.ContentItem.findByPk(id))!;
    expect(seen.status).toBe('ready_for_review');
    const seenRevision = seen.revision; // the fakes hand back the live row, so keep the number
    await expect(assertAltTextEditable(asset.id)).resolves.toBeUndefined();
    await (await models.MediaAsset.findByPk(asset.id))!.update({ alt_text: 'Words the reviewer never saw' });
    expect(await recordAltTextEdit(asset.id, AUTHOR)).toEqual([id]);
    expect((await models.ContentItem.findByPk(id))!.revision).toBe(seenRevision + 1);
    await expect(decideApproval(id, 'approved', REVIEWER, 'Looks good.')).rejects.toMatchObject({ status: 409, errorClass: 'StaleRequest' });
    expect((await models.ContentItem.findByPk(id))!.status).not.toBe('approved');
  });

  it.each(['idea', 'draft', 'changes_requested', 'validation_failed'])('a description change moves the revision of a %s post carrying the file', async (status) => {
    const item = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status, revision: 4 });
    const asset = await assetOn(item.id, 'b', ALT);
    expect(await recordAltTextEdit(asset.id, AUTHOR)).toEqual([item.id]);
    const after = (await models.ContentItem.findByPk(item.id))!;
    expect(after.revision).toBe(5);
    expect(after.status).toBe(status);
  });

  it('a description change leaves published posts, imported history and loose files alone', async () => {
    const published = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'published', revision: 2 });
    const imported = await models.ContentItem.create({ tenant_id: 't-1', brand_id: 'b', title: 'T', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 2, metadata: { readOnly: true, provenance: 'linkedin_import' } });
    const asset = await assetOn(published.id, 'b', ALT);
    await models.ContentItemMedia.create({ content_item_id: imported.id, media_asset_id: asset.id, position: 0 });
    expect(await recordAltTextEdit(asset.id, AUTHOR)).toEqual([]);
    expect((await models.ContentItem.findByPk(published.id))!.revision).toBe(2);
    expect((await models.ContentItem.findByPk(imported.id))!.revision).toBe(2);
    const loose = await models.MediaAsset.create({ tenant_id: 't-1', brand_id: 'b', kind: 'image', mime_type: 'image/png', storage_key: 'k3', alt_text: ALT });
    expect(await recordAltTextEdit(loose.id, AUTHOR)).toEqual([]);
  });

  it('re-uploading a file does not fill in a missing description while an approved post carries it', async () => {
    const { id, brandId } = await scheduledPost();
    const other = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brandId, title: 'Other', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    const bytes = await png();
    const first = await attachMedia({ contentItemId: other.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId });
    const asset = (await models.MediaAsset.findByPk(first.mediaAssetId))!;
    await asset.update({ alt_text: null });
    await models.ContentItemMedia.create({ content_item_id: id, media_asset_id: asset.id, position: 0 }); // the approved post carries it
    const third = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brandId, title: 'Third', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    await attachMedia({ contentItemId: third.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: 'Words nobody approved', uploadedBy: AUTHOR.adminId });
    expect((await models.MediaAsset.findByPk(asset.id))!.alt_text).toBeNull();
    expect((await models.ContentItem.findByPk(id))!.status).toBe('scheduled');
  });

  it('re-uploading a file does not fill a missing description while a post mid-publish with a retry waiting carries it', async () => {
    const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'c', name: 'C', status: 'active', timezone: 'America/Chicago' });
    const live = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'L', canonical_body: 'B', content_type: 'text', status: 'publishing', revision: 2 });
    const bytes = await png();
    const first = await attachMedia({ contentItemId: live.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId });
    await (await models.MediaAsset.findByPk(first.mediaAssetId))!.update({ alt_text: null });
    await models.PublishingJob.create({ content_item_id: live.id, provider: 'x', state: 'retrying', attempts: 1, content_revision: 2 });
    const b = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'B', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    await attachMedia({ contentItemId: b.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: 'Words nobody approved', uploadedBy: AUTHOR.adminId });
    expect((await models.MediaAsset.findByPk(first.mediaAssetId))!.alt_text).toBeNull();
  });

  it('if recording the fill fails, the missing description is not written, so a retry still records it', async () => {
    const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'c', name: 'C', status: 'active', timezone: 'America/Chicago' });
    const a = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'A', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    const bytes = await png();
    const first = await attachMedia({ contentItemId: a.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId });
    await (await models.MediaAsset.findByPk(first.mediaAssetId))!.update({ alt_text: null });
    const b = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'B', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    // The fill's record is the first snapshot taken by this upload (it runs before the attach's own recorded change).
    jest.spyOn(composerEdits, 'snapshotItem').mockRejectedValueOnce(new Error('database down'));
    await expect(attachMedia({ contentItemId: b.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: 'Filled later', uploadedBy: AUTHOR.adminId })).rejects.toThrow('database down');
    expect((await models.MediaAsset.findByPk(first.mediaAssetId))!.alt_text).toBeNull();
  });

  it('re-uploading a file keeps the description it already has', async () => {
    const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'c', name: 'C', status: 'active', timezone: 'America/Chicago' });
    const a = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'A', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    const bytes = await png();
    const first = await attachMedia({ contentItemId: a.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId });
    const aRevision = (await models.ContentItem.findByPk(a.id))!.revision;
    const b = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'B', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    await attachMedia({ contentItemId: b.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: 'A different description', uploadedBy: AUTHOR.adminId });
    expect((await models.MediaAsset.findByPk(first.mediaAssetId))!.alt_text).toBe(ALT);
    expect((await models.ContentItem.findByPk(a.id))!.revision).toBe(aRevision);
  });

  it('re-uploading a file still fills in a missing description when no approved post carries it', async () => {
    const brand = await models.Brand.create({ id: '22222222-2222-4222-8222-222222222222', tenant_id: 't-1', slug: 'c', name: 'C', status: 'active', timezone: 'America/Chicago' });
    const a = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'A', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    const bytes = await png();
    const first = await attachMedia({ contentItemId: a.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: ALT, uploadedBy: AUTHOR.adminId });
    await (await models.MediaAsset.findByPk(first.mediaAssetId))!.update({ alt_text: null });
    const aRevision = (await models.ContentItem.findByPk(a.id))!.revision;
    const b = await models.ContentItem.create({ tenant_id: 't-1', brand_id: brand.id, title: 'B', canonical_body: 'B', content_type: 'text', status: 'draft', revision: 1 });
    await attachMedia({ contentItemId: b.id, bytes, claimedMimeType: 'image/png', originalFilename: 'x.png', altText: 'Filled later', uploadedBy: AUTHOR.adminId });
    expect((await models.MediaAsset.findByPk(first.mediaAssetId))!.alt_text).toBe('Filled later');
    // Post A already carried the file and has no approval: a reviewer may have read it with no description, so the
    // fill is recorded on it as an edit (pair 9 cycle 1), the same rule as a library edit.
    expect((await models.ContentItem.findByPk(a.id))!.revision).toBe(aRevision + 1);
  });
});
