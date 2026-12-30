/**
 * One approval process (Ali, 2026-12-29: "there should be one approval process - not two - they should be connected").
 *
 * A brand-engine post enters the SHARED approval queue (content_items ready_for_review + a pending
 * content_approval_requests row) as soon as it is drafted, and approving it from the shared path (the composer confirm
 * step) ends exactly as approving it on the brand engine page does: decided, then scheduled at its slot's time.
 *
 * The content workflow services are REAL; persistence is the in-memory fake set (as in brandApprovalQueue.test.ts).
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
jest.mock('../../brandContent/talentReview', () => ({ ...jest.requireActual('../../brandContent/talentReview'), talentRefusal: jest.fn(async () => null) }));

import * as mockedModels from '../../../models';
import { resetAll } from '../../publishing/__tests__/fakeModels';
import { makeBrandQueueFixture, type BrandQueueFixture, type QueueModels } from './fixtures/brandQueueFixture';
import { approveSlot, editSlot, readWeek } from '../approvalQueue';
import { sendToSharedQueue, ENGINE_ACTOR } from '../reviewSend';
import { decideSharedApproval, type SharedDecisionDeps } from '../sharedApproval';
import { NOT_APPROVER_MESSAGE } from '../approverRule';
import { brandSlotSummaries, mediaKindOf } from '../sharedQueueView';
import { backfill, defaultBackfillDeps } from '../../../scripts/backfillBrandDraftsToSharedQueue';
import type { ProgramView } from '../programStore';

const models = mockedModels as unknown as QueueModels;
const ALI = { adminId: '7865c726-ea85-4ed3-bbd7-8413e334ecad', email: 'ali@colaberry.com' };
/** Friday 2026-12-11, 8:00 AM Central. */
const NOW = new Date('2026-12-11T14:00:00Z');
/** Monday 2026-12-14 7:45 AM Central. */
const MON_AM = new Date('2026-12-14T13:45:00Z');

let fx: BrandQueueFixture;
let brandId: string;
const item = async (id: string) => (await models.ContentItem.findByPk(id))!;
const slotRow = async (id: string) => (await models.ContentPlanSlot.findByPk(id))!;
const pending = (id: string) => models.ContentApprovalRequest.findAll({ where: { content_item_id: id, status: 'pending' } });
const live = async (id: string) => (await models.PublishingJob.findAll({ where: { content_item_id: id } })).filter((j) => j.state === 'pending');

/** A post the drafter just saved: a draft on a slot in state drafted. */
async function drafted(at: Date = MON_AM, key = 'am'): Promise<{ p: string; s: string }> {
  const p = await fx.post();
  const s = await fx.slot(at, p, key);
  await (await slotRow(s)).update({ state: 'drafted' });
  return { p, s };
}

const program = (): ProgramView => ({ id: 'prog', tenant_id: 't-1', brand_id: brandId, updated_at: NOW.toISOString(), fields: { approver_admin_id: null } });
const deps: SharedDecisionDeps = { programFor: async (b) => (b === brandId ? program() : null) };
const allow = jest.fn(async () => true);
const deny = jest.fn(async () => false);

beforeEach(async () => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  allow.mockClear();
  deny.mockClear();
  fx = await makeBrandQueueFixture(models, ALI);
  brandId = fx.brandId;
});
afterEach(() => { jest.restoreAllMocks(); });

describe('A. a drafted post goes into the shared queue', () => {
  it('lands ready_for_review with one pending request at its revision, and its slot follows', async () => {
    const { p, s } = await drafted();
    expect(await sendToSharedQueue(p, ENGINE_ACTOR, NOW)).toEqual({ outcome: 'sent' });
    expect(await item(p)).toMatchObject({ status: 'ready_for_review', human_approved: false });
    const open = await pending(p);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ revision_at_request: (await item(p)).revision, requested_by: null, brand_id: brandId });
    expect((await slotRow(s)).state).toBe('ready_for_review');
  });

  it('idempotent: a second send is a no-op with still one request', async () => {
    const { p } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    expect(await sendToSharedQueue(p, ENGINE_ACTOR, NOW)).toEqual({ outcome: 'already' });
    expect(models.ContentApprovalRequest.rows).toHaveLength(1);
  });

  it('a refusal leaves it a draft with the reason on the post, no request, and the brand engine page shows why', async () => {
    const { p, s } = await drafted();
    await (await item(p)).update({ canonical_body: '' });
    await models.ContentVariant.update({ body: '', validation_state: 'unvalidated' }, { where: { content_item_id: p } });
    const r = await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    expect(r).toMatchObject({ outcome: 'refused', refusal: { error_class: 'ValidationFailed', at: NOW.toISOString() } });
    expect((await item(p)).status).toBe('draft');
    expect((await item(p)).metadata.review_send).toMatchObject({ error_class: 'ValidationFailed', message: expect.stringContaining('Validation failed') });
    expect(models.ContentApprovalRequest.rows).toHaveLength(0);
    expect((await slotRow(s)).state).toBe('drafted');
    const w = await readWeek(brandId, NOW, '2026-12-14', async () => []);
    expect(w.week[0].item?.review_refusal).toMatchObject({ error_class: 'ValidationFailed' });
  });

  it('a later successful send clears the stored refusal', async () => {
    const { p } = await drafted();
    await (await item(p)).update({ metadata: { ...(await item(p)).metadata, review_send: { error_class: 'X', message: 'old', at: NOW.toISOString(), revision: 1 } } });
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    expect((await item(p)).metadata.review_send).toBeUndefined();
  });

  it('a post already approved or scheduled is never pulled back into review', async () => {
    const { p, s } = await drafted();
    await approveSlot(brandId, s, await fx.revision(p), ALI, NOW);
    expect(await sendToSharedQueue(p, ENGINE_ACTOR, NOW)).toEqual({ outcome: 'not_a_draft', status: 'scheduled' });
    expect((await slotRow(s)).state).toBe('scheduled');
  });
});

describe('B. approving in either place gives the same result', () => {
  it('approving from the shared path schedules it at the slot time; the slot shows scheduled', async () => {
    const { p, s } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const r = await decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps);
    expect(allow).toHaveBeenCalledTimes(1);
    expect(r.slot?.state).toBe('scheduled');
    expect(r.item).toMatchObject({ status: 'scheduled', human_approved: true });
    expect(new Date((await item(p)).scheduled_for).toISOString()).toBe(MON_AM.toISOString());
    expect((await live(p)).map((j) => new Date(j.publish_at).toISOString())).toEqual([MON_AM.toISOString()]);
    expect((await slotRow(s)).state).toBe('scheduled');
    expect(models.ContentApprovalEvent.rows).toEqual([expect.objectContaining({ event_type: 'approved', actor_admin_id: ALI.adminId })]);
    // Approving again from either door is a no-op: one event, one job.
    await decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps);
    expect((await approveSlot(brandId, s, await fx.revision(p), ALI, NOW)).already).toBe(true);
    expect(models.ContentApprovalEvent.rows).toHaveLength(1);
    expect(await live(p)).toHaveLength(1);
  });

  it('approving from the brand engine works for a post already ready_for_review, and it leaves the shared list', async () => {
    const { p, s } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const r = await approveSlot(brandId, s, await fx.revision(p), ALI, NOW);
    expect(r.slot.state).toBe('scheduled');
    expect(models.ContentApprovalRequest.rows).toHaveLength(1); // the drafter's request was decided, no second one
    expect(models.ContentApprovalRequest.rows[0].status).toBe('approved');
    expect((await models.ContentItem.findAll({ where: { brand_id: brandId, status: 'ready_for_review' } }))).toHaveLength(0);
  });

  it('asking for changes from the shared path sends the slot back to drafted', async () => {
    const { p, s } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const r = await decideSharedApproval(p, 'changes_requested', ALI, 'Shorter please', allow, { now: NOW }, deps);
    expect(r.item.status).toBe('changes_requested');
    expect((await slotRow(s)).state).toBe('drafted');
    expect(await live(p)).toHaveLength(0);
  });

  it('a post on no brand slot is decided exactly as before: approved, not scheduled, no approver lookup', async () => {
    const p = await fx.postInReview();
    const r = await decideSharedApproval(p, 'approved', ALI, null, deny, { now: NOW }, deps);
    expect(deny).not.toHaveBeenCalled();
    expect(r).toMatchObject({ slot: null, item: { status: 'approved' } });
    expect(await live(p)).toHaveLength(0);
  });
});

describe('B. the shared path keeps the brand guards', () => {
  it('someone who is not the brand\'s approver is refused (403, the queue\'s own message) and nothing is written', async () => {
    const { p } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    for (const d of ['approved', 'changes_requested', 'rejected'] as const) {
      await expect(decideSharedApproval(p, d, ALI, null, deny, { now: NOW }, deps)).rejects.toMatchObject({ status: 403, errorClass: 'NotApprover', message: NOT_APPROVER_MESSAGE });
    }
    expect((await item(p)).status).toBe('ready_for_review');
    expect(models.ContentApprovalEvent.rows).toHaveLength(0);
  });

  it('a brand slot whose brand has no program is refused, never left open', async () => {
    const { p } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    await expect(decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, { programFor: async () => null })).rejects.toMatchObject({ status: 403 });
  });

  it('the 30-minute cutoff is enforced with the same message as the brand engine; at 31 minutes it schedules', async () => {
    const { p, s } = await drafted(new Date(NOW.getTime() + 30 * 60_000));
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const queueRefusal = await approveSlot(brandId, s, await fx.revision(p), ALI, NOW).catch((e) => e);
    const sharedRefusal = await decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps).catch((e) => e);
    expect(sharedRefusal).toMatchObject({ status: 409, errorClass: 'ApprovalCutoff' });
    expect(sharedRefusal.message).toBe(queueRefusal.message);
    expect(await live(p)).toHaveLength(0);
    const later = await drafted(new Date(NOW.getTime() + 31 * 60_000), 'pm');
    await sendToSharedQueue(later.p, ENGINE_ACTOR, NOW);
    expect((await decideSharedApproval(later.p, 'approved', ALI, null, allow, { now: NOW }, deps)).slot?.state).toBe('scheduled');
  });

  it('a missed slot is refused on the shared path with the brand engine\'s message', async () => {
    const { p, s } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    await (await slotRow(s)).update({ state: 'missed' });
    await expect(decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps)).rejects.toMatchObject({ errorClass: 'SlotMissed', message: expect.stringContaining('This slot was missed') });
  });
});

describe('edits after sending re-request approval', () => {
  it('an edit on the brand engine withdraws the stale request and sends the new revision; the shared path then approves it', async () => {
    const { p, s } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const seen = await fx.revision(p);
    const r = await editSlot(brandId, s, seen, 'Join us Thursday at 6.', ALI);
    expect(r.slot.state).toBe('ready_for_review');
    const now = await item(p);
    expect(now).toMatchObject({ status: 'ready_for_review', canonical_body: 'Join us Thursday at 6.' });
    const open = await pending(p);
    expect(open).toHaveLength(1);
    expect(open[0].revision_at_request).toBe(now.revision);
    expect(models.ContentApprovalRequest.rows.filter((x) => x.status === 'withdrawn')).toHaveLength(1);
    expect((await decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps)).slot?.state).toBe('scheduled');
  });

  it('an edit made around the queue (a stale open request): with no revision named the shared path refuses; naming the current one re-sends and approves', async () => {
    const { p } = await drafted();
    await sendToSharedQueue(p, ENGINE_ACTOR, NOW);
    const bumped = (await fx.revision(p)) + 1;
    await (await item(p)).update({ revision: bumped }); // e.g. media attached in the composer after the send
    await expect(decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW }, deps)).rejects.toMatchObject({ status: 409, errorClass: 'StaleRequest' });
    await expect(decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW, seenRevision: bumped - 1 }, deps)).rejects.toMatchObject({ errorClass: 'StaleRevision' });
    const r = await decideSharedApproval(p, 'approved', ALI, null, allow, { now: NOW, seenRevision: bumped }, deps);
    expect(r.slot?.state).toBe('scheduled');
  });

  it('editing an approved post invalidates it and puts it back in the shared queue', async () => {
    const { p, s } = await drafted();
    await approveSlot(brandId, s, await fx.revision(p), ALI, NOW);
    const r = await editSlot(brandId, s, await fx.revision(p), 'Join us Friday.', ALI);
    expect(r.invalidated).toBe(true);
    expect(await item(p)).toMatchObject({ status: 'ready_for_review', human_approved: false });
    expect(await live(p)).toHaveLength(0);
    expect(await pending(p)).toHaveLength(1);
  });
});

describe('D. the backfill', () => {
  it('dry run writes nothing; apply sends only future drafts outside the cutoff; a second apply finds nothing', async () => {
    const a = await drafted();
    const b = await drafted(new Date('2026-12-15T13:45:00Z'));
    const inCutoff = await drafted(new Date(NOW.getTime() + 20 * 60_000), 'pm');
    const past = await drafted(new Date('2026-12-10T13:45:00Z'));
    const snapshot = () => JSON.stringify([models.ContentItem.rows, models.ContentApprovalRequest.rows, models.ContentPlanSlot.rows]);
    const before = snapshot();

    const dry = await backfill(false, NOW);
    expect(dry.mode).toBe('dry_run');
    expect(dry.candidates.map((c) => c.item_id).sort()).toEqual([a.p, b.p].sort());
    expect(dry.sent).toEqual([]);
    expect(snapshot()).toBe(before);

    const run = await backfill(true, NOW, defaultBackfillDeps);
    expect(run.sent.sort()).toEqual([a.p, b.p].sort());
    expect(run.failed).toEqual([]);
    expect((await item(a.p)).status).toBe('ready_for_review');
    expect((await item(inCutoff.p)).status).toBe('draft');
    expect((await item(past.p)).status).toBe('draft');

    const again = await backfill(true, NOW);
    expect(again.candidates).toEqual([]);
    expect(models.ContentApprovalRequest.rows).toHaveLength(2);
  });

  it('one failed send is counted with its class and the rest go on', async () => {
    const a = await drafted();
    const b = await drafted(new Date('2026-12-15T13:45:00Z'));
    const r = await backfill(true, NOW, {
      candidates: defaultBackfillDeps.candidates,
      send: async (c) => { if (c.item_id === a.p) throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); return sendToSharedQueue(c.item_id); },
    });
    expect(r.failed).toEqual([{ item_id: a.p, error_class: 'SequelizeConnectionError' }]);
    expect(r.sent).toEqual([b.p]);
  });
});

describe('C. what the shared list shows about a brand post', () => {
  it('carries the slot time, media kind and the brand engine link for a brand post, and nothing for any other post', async () => {
    const { p, s } = await drafted();
    const other = await fx.post();
    const lister = jest.fn(async (id: string) => (id === p ? [{ mimeType: 'application/pdf', url: null, pages: 7, position: 0 }] : []));
    const out = await brandSlotSummaries([{ id: p, content_type: 'document' }, { id: other, content_type: 'text' }], lister);
    expect(out.get(p)).toEqual({
      slot_id: s, brand_id: brandId, scheduled_for: MON_AM.toISOString(), state: 'drafted', media_kind: 'carousel', slides: 7,
      thumbnail_url: null, engine_url: `/admin/marketing/brand-engine?brand=${brandId}&tab=week`,
    });
    expect(out.has(other)).toBe(false);
    expect(lister).toHaveBeenCalledTimes(1);
  });

  it('a media read failure still lists the post, from its content type, with no thumbnail', async () => {
    const { p } = await drafted();
    const out = await brandSlotSummaries([{ id: p, content_type: 'image' }], async () => { throw new Error('s3 down'); });
    expect(out.get(p)).toMatchObject({ media_kind: 'image', thumbnail_url: null });
  });

  it('an empty list reads nothing', async () => {
    expect((await brandSlotSummaries([], async () => { throw new Error('never'); })).size).toBe(0);
  });

  it('media kinds: images make a carousel or an image with a thumbnail; video; text by default', () => {
    const img = (n: number, url: string | null = 'https://m/x.png') => ({ mimeType: 'image/png', url, pages: null, position: n });
    expect(mediaKindOf('carousel', [img(1, 'https://m/b.png'), img(0, 'https://m/a.png')])).toEqual({ kind: 'carousel', slides: 2, thumbnail: 'https://m/a.png' });
    expect(mediaKindOf('image', [img(0)])).toEqual({ kind: 'image', slides: null, thumbnail: 'https://m/x.png' });
    expect(mediaKindOf('video', [{ mimeType: 'video/mp4', url: 'u', pages: null, position: 0 }])).toEqual({ kind: 'video', slides: null, thumbnail: null });
    expect(mediaKindOf('text', [])).toEqual({ kind: 'text', slides: null, thumbnail: null });
    expect(mediaKindOf('carousel', [])).toEqual({ kind: 'carousel', slides: null, thumbnail: null });
  });
});
