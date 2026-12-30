/**
 * BE2.1: the approval queue. The content workflow services are REAL (compose, validate, send for
 * approval, decide, schedule, recordEdit); only persistence is the in-memory fake the publishing
 * end-to-end test uses, plus a fake for content_plan_slots.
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
import { makeBrandQueueFixture, type BrandQueueFixture, type QueueModels } from './fixtures/brandQueueFixture';
import { buildSeedPlan } from '../brandContentSeedPlan';
import { runComposerAction } from '../../content/composerActionService';
import { listItemLinks } from '../../content/composerLinkService';
import { __resetLinkableHostnameCache } from '../../journeyLinkRewriter';
import { decideApproval } from '../../content/contentApprovalService';
import { approveSlot, editSlot, readWeek, rescheduleSlot, skipSlot, weekStartFor } from '../approvalQueue';

const models = mockedModels as unknown as QueueModels;
const ALI = { adminId: '7865c726-ea85-4ed3-bbd7-8413e334ecad', email: 'ali@colaberry.com' };
/** Friday 2026-12-11, 8:00 AM Central. */
const NOW = new Date('2026-12-11T14:00:00Z');
/** Monday 2026-12-14 7:45 AM Central (CST = UTC-6). */
const MON_AM = new Date('2026-12-14T13:45:00Z');

let fx: BrandQueueFixture;
let brandId: string;
const post = (body?: string) => fx.post(body);
const slot = (at: Date, itemId: string | null, key?: string) => fx.slot(at, itemId, key);

const item = async (id: string) => (await models.ContentItem.findByPk(id))!;
/** The revision the approver sees (composing the variants is itself a recorded edit). */
const rev = (id: string) => fx.revision(id);
const jobs = (id: string) => models.PublishingJob.findAll({ where: { content_item_id: id } });
const live = async (id: string) => (await jobs(id)).filter((j) => j.state === 'pending');

beforeEach(async () => {
  resetAll(models);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  fx = await makeBrandQueueFixture(models, ALI);
  brandId = fx.brandId;
});
afterEach(() => { jest.restoreAllMocks(); });

describe('BE2.1 reading the week', () => {
  it('returns the Central week from Monday, today\'s slots separately, each with its post', async () => {
    expect(weekStartFor(NOW)).toBe('2026-12-07');
    const p = await post();
    await slot(new Date('2026-12-11T13:45:00Z'), p, 'am'); // Fri am (today)
    await slot(new Date('2026-12-11T18:15:00Z'), null, 'pm'); // Fri pm (today)
    await slot(MON_AM, null, 'am'); // next week: not in this one
    const w = await readWeek(brandId, NOW);
    expect(w.week_start).toBe('2026-12-07');
    expect(w.week).toHaveLength(2);
    expect(w.today_slots.map((s) => s.slot_key)).toEqual(['am', 'pm']);
    expect(w.today_slots[0].item).toMatchObject({ id: p, status: 'draft', revision: await rev(p), body: 'Join us Thursday.' });
    expect((await readWeek(brandId, NOW, '2026-12-14')).week.map((s) => s.local_date)).toEqual(['2026-12-14']);
  });

  it('BE2.5 BREAK: the Central week holds across the year end and on both clock-change Sundays', async () => {
    // Thu 2026-12-31 11:30 PM Central is 05:30 UTC on Jan 1: still 2026, still the week of Dec 28.
    const nye = new Date('2027-01-01T05:30:00Z');
    expect(weekStartFor(nye)).toBe('2026-12-28');
    expect(weekStartFor(new Date('2027-01-04T05:59:00Z'))).toBe('2026-12-28'); // Sun Jan 3, 11:59 PM CST
    expect(weekStartFor(new Date('2027-01-04T06:00:00Z'))).toBe('2027-01-04'); // Mon Jan 4, midnight CST
    const p = await post();
    await slot(new Date('2027-01-03T18:15:00Z'), p, 'pm'); // Sun Jan 3, 12:15 PM CST
    await slot(new Date('2026-12-28T13:45:00Z'), null, 'am'); // Mon Dec 28, 7:45 AM CST
    await slot(new Date('2027-01-04T13:45:00Z'), null, 'am'); // next week
    const w = await readWeek(brandId, nye);
    expect(w.week_start).toBe('2026-12-28');
    expect(w.today).toBe('2026-12-31');
    expect(w.week.map((s) => s.local_date)).toEqual(['2026-12-28', '2027-01-03']);
    expect(w.today_slots).toEqual([]);
    // Fall back (Sun 2026-11-01): Sunday belongs to the week of Oct 26 from its first minute to its last.
    expect(weekStartFor(new Date('2026-11-01T05:30:00Z'))).toBe('2026-10-26'); // 12:30 AM CDT
    expect(weekStartFor(new Date('2026-11-02T05:30:00Z'))).toBe('2026-10-26'); // 11:30 PM CST
    expect(weekStartFor(new Date('2026-11-02T06:00:00Z'))).toBe('2026-11-02'); // Mon, midnight CST
    // Spring forward (Sun 2027-03-14).
    expect(weekStartFor(new Date('2027-03-15T04:59:00Z'))).toBe('2027-03-08'); // Sun 11:59 PM CDT
    expect(weekStartFor(new Date('2027-03-15T05:00:00Z'))).toBe('2027-03-15'); // Mon, midnight CDT
  });

  it('another brand\'s slots never appear', async () => {
    await models.ContentPlanSlot.create({ tenant_id: 't-1', brand_id: 'other', local_date: '2026-12-11', slot_key: 'am', scheduled_for: MON_AM, pillar: 'x', format: 'text' });
    expect((await readWeek(brandId, NOW)).week).toHaveLength(0);
  });

  it('BE2.2: each post carries its media for the preview, in order; an empty slot has no item', async () => {
    const p = await post();
    await slot(new Date('2026-12-11T13:45:00Z'), p, 'am');
    await slot(new Date('2026-12-11T18:15:00Z'), null, 'pm');
    const lister = jest.fn(async (id: string) => (id === p ? [
      { url: 'https://media.example/a.png', mimeType: 'image/png', altText: 'Before', position: 0 },
      { url: null, mimeType: 'application/pdf', altText: null, position: 1 },
    ] : []));
    const w = await readWeek(brandId, NOW, undefined, lister);
    expect(w.today_slots[0].item?.media).toEqual([
      { url: 'https://media.example/a.png', mime_type: 'image/png', alt_text: 'Before', position: 0 },
      { url: null, mime_type: 'application/pdf', alt_text: null, position: 1 },
    ]);
    expect(w.today_slots[1].item).toBeNull();
    expect(lister).toHaveBeenCalledTimes(1);
  });

  it('BE2.2: a media read failure fails the read rather than showing a post without its pictures', async () => {
    const p = await post();
    await slot(new Date('2026-12-11T13:45:00Z'), p, 'am');
    await expect(readWeek(brandId, NOW, undefined, async () => { throw new Error('db down'); })).rejects.toThrow('db down');
  });
});

describe('BE2.1 approve', () => {
  it('from draft: sends, approves as Ali (on the approval event), and queues at the slot time', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    const r = await approveSlot(brandId, s, await rev(p), ALI, NOW);
    expect(r.already).toBe(false);
    expect(r.slot.state).toBe('scheduled');
    expect(await item(p)).toMatchObject({ status: 'scheduled', human_approved: true });
    expect(new Date((await item(p)).scheduled_for).toISOString()).toBe(MON_AM.toISOString());
    const ev = models.ContentApprovalEvent.rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: 'approved', actor_admin_id: ALI.adminId, actor_email: ALI.email });
    expect((await live(p)).map((j) => new Date(j.publish_at).toISOString())).toEqual([MON_AM.toISOString()]);
  });

  describe('BE7.1 links (BCE-25)', () => {
    const LINK = 'https://enterprise.colaberry.ai/r/ABCD2345';
    /** An engine draft on a slot, under the brand's real published rules. */
    async function engineDraft(body: string, metadata: Record<string, unknown>) {
      await models.BrandGovernanceRule.create({ tenant_id: 't-1', brand_id: brandId, version: 1, rules: { ...buildSeedPlan().rules, version: 1 } });
      const p = await post();
      await models.ContentItem.update({ canonical_body: body, metadata }, { where: { id: p } });
      await models.ContentVariant.update({ body }, { where: { content_item_id: p } }); // as the drafter leaves it: same text
      return { p, s: await slot(MON_AM, p) };
    }

    it('a post that is not an offer is refused with a link, and nothing is written', async () => {
      const { p, s } = await engineDraft(`The build took an hour. ${LINK}`, { hasOffer: false, draft: {} });
      await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'LinkPlacement', message: expect.stringContaining(LINK) });
      expect((await item(p)).status).toBe('draft');
      expect(models.ContentApprovalRequest.rows).toHaveLength(0);
      expect(await jobs(p)).toHaveLength(0);
    });

    it('Ali can approve it with the link: queued, with who allowed which link on the post', async () => {
      const { p, s } = await engineDraft(`The build took an hour. ${LINK}`, { hasOffer: false, draft: { slot_id: 'x' } });
      const r = await approveSlot(brandId, s, await rev(p), ALI, NOW, { allowLink: true });
      expect(r.slot.state).toBe('scheduled');
      expect((await item(p)).metadata).toMatchObject({ draft: { slot_id: 'x' }, link_override: { links: [LINK], by: ALI.adminId, email: ALI.email, at: NOW.toISOString() } });
      expect(await live(p)).toHaveLength(1);
    });

    it('the override does not carry over to a different link added later', async () => {
      const { p, s } = await engineDraft(`The build took an hour. ${LINK}`, { hasOffer: false, draft: {} });
      await approveSlot(brandId, s, await rev(p), ALI, NOW, { allowLink: true });
      await editSlot(brandId, s, await rev(p), 'The build took an hour. https://enterprise.colaberry.ai/other', ALI);
      await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ errorClass: 'LinkPlacement' });
    });

    it('an offer post with its own link last is approved with no override', async () => {
      const { p, s } = await engineDraft(`Want this mapped for your own workflow? Start with our AI interview.\n\n${LINK}`, { hasOffer: true, draft: { link: { tracked_link_id: 'l', url: LINK } } });
      expect((await approveSlot(brandId, s, await rev(p), ALI, NOW)).slot.state).toBe('scheduled');
      expect((await item(p)).metadata.link_override).toBeUndefined();
    });

    it('the composer preview shows a brand link with its stored UTM values, what the redirect sends', async () => {
      __resetLinkableHostnameCache();
      await models.BrandDomain.create({ tenant_id: 't-1', brand_id: brandId, hostname: 'enterprise.colaberry.ai', purpose: 'web' });
      const { p } = await engineDraft('x', { hasOffer: true, draft: {} });
      const utm = { utm_source: 'linkedin', utm_medium: 'organic_personal', utm_campaign: 'split-the-work-2027w03', utm_content: 'tue-pm_proof_offer_text', utm_term: 'ci_8f3a2c' };
      const link = await models.TrackedLink.create({ tenant_id: 't-1', brand_id: brandId, short_code: 'ABCD2345', destination_url: 'https://enterprise.colaberry.ai/split-the-work', status: 'active', ...utm });
      await models.ContentVariant.update({ tracked_link_id: link.id }, { where: { content_item_id: p } });
      const [shown] = await listItemLinks(p);
      expect(shown).toMatchObject({ shortUrl: LINK, utm });
      expect(Object.fromEntries(new URL(shown.finalUrl).searchParams)).toEqual(utm);
    });

    it('the composer cannot approve around it', async () => {
      const { p } = await engineDraft('The build took an hour.', { hasOffer: false, draft: {} });
      await runComposerAction(p, 'send_for_approval', ALI, null);
      await models.ContentItem.update({ canonical_body: `The build took an hour. ${LINK}` }, { where: { id: p } });
      await expect(decideApproval(p, 'approved', ALI, null, NOW)).rejects.toMatchObject({ errorClass: 'LinkPlacement' });
    });
  });

  it('double approve: the second is a no-op; one event, one job', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    const again = await approveSlot(brandId, s, await rev(p), ALI, NOW);
    expect(again.already).toBe(true);
    expect(models.ContentApprovalEvent.rows).toHaveLength(1);
    expect(await jobs(p)).toHaveLength(1);
  });

  it('a stale revision is refused and nothing is written', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    const seen = await rev(p);
    await (await item(p)).update({ revision: seen + 1 }); // someone edited after the approver loaded the page
    await expect(approveSlot(brandId, s, seen, ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'StaleRevision' });
    expect(models.ContentApprovalRequest.rows).toHaveLength(0);
    expect(models.ContentApprovalEvent.rows).toHaveLength(0);
    expect((await item(p)).status).toBe('draft');
  });

  it('a slot whose time has passed is refused before anything is written', async () => {
    const p = await post();
    const s = await slot(new Date('2026-12-10T13:45:00Z'), p);
    await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'SlotPassed' });
    expect(models.ContentApprovalRequest.rows).toHaveLength(0);
  });

  it('BE4.3: at 30 minutes before the post approval is closed; at 31 it still works', async () => {
    const at = new Date(NOW.getTime() + 30 * 60_000);
    const p = await post();
    const s = await slot(at, p);
    await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'ApprovalCutoff' });
    expect(models.ContentApprovalRequest.rows).toHaveLength(0);
    expect(await live(p)).toHaveLength(0);
    const q = await post();
    const t = await slot(new Date(NOW.getTime() + 31 * 60_000), q, 'pm');
    expect((await approveSlot(brandId, t, await rev(q), ALI, NOW)).slot.state).toBe('scheduled');
  });

  it('BE4.3: a missed slot cannot be approved back into the queue; moving it reopens it', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await (await models.ContentPlanSlot.findByPk(s))!.update({ state: 'missed', reason: 'Not approved 30 minutes before its time.' });
    await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'SlotMissed' });
    expect(await live(p)).toHaveLength(0);
    const moved = await rescheduleSlot(brandId, s, await rev(p), new Date('2026-12-15T13:45:00Z'), ALI, NOW);
    expect(moved.state).toBe('ready_for_review'); // back in the shared approval queue (reviewSend.ts)
    expect((await approveSlot(brandId, s, await rev(p), ALI, NOW)).slot.state).toBe('scheduled');
  });

  it('BE7.7: a post that failed to post is moved to a new time from the queue, re-approved, and queued once at that time', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    // The worker gave up near its time (dead-lettered) and BrandMissedSlot closed the slot.
    await models.PublishingJob.update({ state: 'dead_lettered', dead_letter_reason: 'retry window closed: upstream' }, { where: { content_item_id: p } });
    await (await item(p)).update({ status: 'publish_failed' });
    await (await models.ContentPlanSlot.findByPk(s))!.update({ state: 'missed', reason: 'Approved, but posting failed and it stopped trying.' });
    const to = new Date('2026-12-15T13:45:00Z');
    const moved = await rescheduleSlot(brandId, s, await rev(p), to, ALI, NOW);
    expect(moved.state).toBe('ready_for_review'); // waiting in the shared approval queue for the new time
    expect((await item(p)).human_approved).toBe(false); // the new time needs a person's approval again
    expect((await approveSlot(brandId, s, await rev(p), ALI, NOW)).slot.state).toBe('scheduled');
    expect((await live(p)).map((j) => new Date(j.publish_at).toISOString())).toEqual([to.toISOString()]);
  });

  it('BE4.3: a missed slot with no post reopens as open when moved', async () => {
    const s = await slot(MON_AM, null);
    await (await models.ContentPlanSlot.findByPk(s))!.update({ state: 'missed', reason: 'No post 30 minutes before its time.' });
    const moved = await rescheduleSlot(brandId, s, 0, new Date('2026-12-15T13:45:00Z'), ALI, NOW);
    expect(moved.state).toBe('open');
  });

  it('an empty slot, another brand\'s slot, and an unknown slot are refused', async () => {
    const empty = await slot(MON_AM, null);
    await expect(approveSlot(brandId, empty, 1, ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NoPost' });
    await expect(approveSlot('other-brand', empty, 1, ALI, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(approveSlot(brandId, 'nope', 1, ALI, NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('a post that fails validation is refused by the composer gate, not approved', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await models.ContentVariant.update({ validation_state: 'unvalidated' }, { where: { content_item_id: p } });
    await (await item(p)).update({ canonical_body: '' });
    await models.ContentVariant.update({ body: '' }, { where: { content_item_id: p } });
    await expect(approveSlot(brandId, s, await rev(p), ALI, NOW)).rejects.toMatchObject({ status: 409 });
    expect(models.ContentApprovalEvent.rows).toHaveLength(0);
  });
});

describe('BE2.1 edit', () => {
  it('editing after approval invalidates it, cancels its job, and sends it back into the shared approval queue', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    const seen = await rev(p);
    await approveSlot(brandId, s, seen, ALI, NOW);
    const r = await editSlot(brandId, s, seen, 'Join us Thursday at 6.', ALI);
    expect(r.invalidated).toBe(true);
    expect(r.slot.state).toBe('ready_for_review');
    expect(r.composer_url).toBe(`/admin/marketing/composer/${p}`);
    expect(await item(p)).toMatchObject({ status: 'ready_for_review', human_approved: false, revision: seen + 1, canonical_body: 'Join us Thursday at 6.' });
    expect((await jobs(p)).map((j) => j.state)).toEqual(['cancelled']);
  });

  it('then approving the new revision queues it again (and the old revision is refused)', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    const seen = await rev(p);
    await approveSlot(brandId, s, seen, ALI, NOW);
    await editSlot(brandId, s, seen, 'Join us Thursday at 6.', ALI);
    await expect(approveSlot(brandId, s, seen, ALI, NOW)).rejects.toMatchObject({ errorClass: 'StaleRevision' });
    const r = await approveSlot(brandId, s, seen + 1, ALI, NOW);
    expect(r.slot.state).toBe('scheduled');
    expect(await live(p)).toHaveLength(1);
  });
});

describe('BE2.1 reschedule', () => {
  it('a queued post moves: old job cancelled, back to draft, slot time moved; approve queues the new time', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    const to = new Date('2026-12-14T13:55:00Z'); // 10 minutes later: inside the tolerance, still re-approved
    const moved = await rescheduleSlot(brandId, s, await rev(p), to, ALI, NOW);
    expect(moved.scheduled_for).toBe(to.toISOString());
    expect(moved.state).toBe('ready_for_review');
    expect(await live(p)).toHaveLength(0);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    expect((await live(p)).map((j) => new Date(j.publish_at).toISOString())).toEqual([to.toISOString()]);
  });

  it('a refused move of a QUEUED post changes nothing: post, job and slot stay exactly as they were', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    await slot(new Date('2026-12-15T13:45:00Z'), null); // Tue am taken
    const before = { ...(await item(p)) };
    const slotOf = async () => (await readWeek(brandId, NOW, '2026-12-14')).week.find((x) => x.id === s);
    const slotBefore = await slotOf();
    await expect(rescheduleSlot(brandId, s, before.revision, new Date('2026-12-15T14:00:00Z'), ALI, NOW))
      .rejects.toMatchObject({ status: 409, errorClass: 'SlotTaken' });
    const after = await item(p);
    expect(after).toMatchObject({ status: 'scheduled', human_approved: true, revision: before.revision });
    expect(new Date(after.scheduled_for).toISOString()).toBe(MON_AM.toISOString());
    expect((await live(p)).map((j) => new Date(j.publish_at).toISOString())).toEqual([MON_AM.toISOString()]);
    expect((await jobs(p)).filter((j) => j.state === 'cancelled')).toHaveLength(0);
    expect(await slotOf()).toEqual(slotBefore);
  });

  it('moving to another day re-dates the slot; a day whose slot is taken is refused; the past is refused', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await slot(new Date('2026-12-15T13:45:00Z'), null); // Tue am taken
    await expect(rescheduleSlot(brandId, s, await rev(p), new Date('2026-12-15T14:00:00Z'), ALI, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'SlotTaken' });
    const wed = await rescheduleSlot(brandId, s, (await item(p)).revision, new Date('2026-12-16T14:00:00Z'), ALI, NOW);
    expect(wed.local_date).toBe('2026-12-16');
    await expect(rescheduleSlot(brandId, s, (await item(p)).revision, new Date('2026-12-01T00:00:00Z'), ALI, NOW)).rejects.toMatchObject({ status: 400 });
  });
});

describe('BE2.1 skip', () => {
  it('frees the slot and leaves the post unpublished: job cancelled, never published', async () => {
    const p = await post();
    const s = await slot(MON_AM, p);
    await approveSlot(brandId, s, await rev(p), ALI, NOW);
    const r = await skipSlot(brandId, s, ALI);
    expect(r).toMatchObject({ already: false, slot: { state: 'skipped', item: null } });
    const row = await models.ContentPlanSlot.findByPk(s);
    expect(row).toMatchObject({ state: 'skipped', content_item_id: null, reason: 'Skipped by ali@colaberry.com' });
    expect((await item(p)).status).not.toMatch(/^(scheduled|publishing|published)$/);
    expect(await live(p)).toHaveLength(0);
    expect((await skipSlot(brandId, s, ALI)).already).toBe(true);
  });

  it('a post in review is withdrawn; a post already going out cannot be skipped', async () => {
    const p = await fx.postInReview();
    const s = await slot(MON_AM, p);
    await skipSlot(brandId, s, ALI);
    expect((await models.ContentApprovalRequest.findOne({ where: { content_item_id: p } }))!.status).toBe('withdrawn');
    const q = await post();
    const s2 = await slot(new Date('2026-12-15T13:45:00Z'), q);
    await (await item(q)).update({ status: 'publishing' });
    await expect(skipSlot(brandId, s2, ALI)).rejects.toMatchObject({ status: 409, errorClass: 'AlreadyPublishing' });
  });
});
