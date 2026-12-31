/**
 * The brand-change guard: how many queued sends would the brand gate cancel if this
 * campaign moved to another brand?
 *
 * Models are mocked (CI has no DATABASE_URL). The decision itself is NOT mocked: the guard
 * uses the real `decideBrandPreference`, which is the point - preview and gate share it.
 */

jest.mock('../../models', () => ({
  Campaign: { findByPk: jest.fn() },
  ScheduledEmail: { findAll: jest.fn() },
  CommunicationPreference: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() },
  LeadTenantContext: { findAll: jest.fn(), findOne: jest.fn() },
}));

import { Campaign, CommunicationPreference, LeadTenantContext, ScheduledEmail } from '../../models';
import { previewBrandChangeImpact, QUEUED_SEND_STATUSES } from '../campaignBrandChangeGuard';

const findCampaign = (Campaign as unknown as { findByPk: jest.Mock }).findByPk;
const findSends = (ScheduledEmail as unknown as { findAll: jest.Mock }).findAll;
const findPrefs = (CommunicationPreference as unknown as { findAll: jest.Mock }).findAll;
const findCtx = (LeadTenantContext as unknown as { findAll: jest.Mock }).findAll;

const CAMPAIGN = 'c0000000-0000-4000-8000-000000000001';
const OLD = { brand_id: 'b-old', tenant_id: 't-1' };
const NEW = { brand_id: 'b-new', tenant_id: 't-1' };

beforeEach(() => {
  jest.clearAllMocks();
  findCampaign.mockResolvedValue({ id: CAMPAIGN, ...OLD, settings: {} });
  findSends.mockResolvedValue([]);
  findPrefs.mockResolvedValue([]);
  findCtx.mockResolvedValue([]);
});

describe('previewBrandChangeImpact', () => {
  it('returns null for a campaign that does not exist', async () => {
    findCampaign.mockResolvedValue(null);
    expect(await previewBrandChangeImpact(CAMPAIGN, NEW)).toBeNull();
  });

  it('counts 0 when nothing is queued (boundary: empty queue)', async () => {
    const out = await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect(out).toMatchObject({ queued_sends: 0, blocked_sends: 0, unchanged: false });
    expect(findPrefs).not.toHaveBeenCalled();
  });

  it('only reads queued statuses', async () => {
    await previewBrandChangeImpact(CAMPAIGN, NEW);
    const where = findSends.mock.calls[0][0].where;
    expect(where.campaign_id).toBe(CAMPAIGN);
    expect(Object.getOwnPropertySymbols(where.status).map((s) => where.status[s])[0]).toEqual([...QUEUED_SEND_STATUSES]);
  });

  it('counts sends whose lead has no relationship, no consent, or a denying preference', async () => {
    findSends.mockResolvedValue([
      { lead_id: 1, channel: 'email' }, // no relationship -> blocked
      { lead_id: 2, channel: 'email' }, // context without consent -> blocked
      { lead_id: 3, channel: 'email' }, // consent -> allowed
      { lead_id: 4, channel: 'sms' }, // preference denies sms -> blocked
      { lead_id: 5, channel: 'email' }, // preference allows email (beats missing context) -> allowed
    ]);
    findCtx.mockResolvedValue([
      { lead_id: 2, consent_contact: false },
      { lead_id: 3, consent_contact: true },
    ]);
    findPrefs.mockResolvedValue([
      { lead_id: 4, email_allowed: true, sms_allowed: false, voice_allowed: false },
      { lead_id: 5, email_allowed: true, sms_allowed: false, voice_allowed: false },
    ]);

    const out = await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect(out).toMatchObject({
      queued_sends: 5,
      blocked_sends: 3,
      blocked_by_reason: { no_relationship: 1, no_consent: 1, preference_denies: 1 },
      current_brand_id: 'b-old',
      new_brand_id: 'b-new',
    });
    // Evaluated under the NEW brand, not the current one.
    expect(findCtx.mock.calls[0][0].where).toMatchObject({ brand_id: 'b-new', tenant_id: 't-1' });
    expect(findPrefs.mock.calls[0][0].where).toMatchObject({ brand_id: 'b-new', category: 'marketing' });
  });

  it('uses the campaign communication_category when one is set', async () => {
    findCampaign.mockResolvedValue({ id: CAMPAIGN, ...OLD, settings: { communication_category: 'course_updates' } });
    findSends.mockResolvedValue([{ lead_id: 1, channel: 'email' }]);
    await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect(findPrefs.mock.calls[0][0].where.category).toBe('course_updates');
  });

  it('counts 0 when the brand is not actually changing', async () => {
    findSends.mockResolvedValue([{ lead_id: 1, channel: 'email' }]);
    const out = await previewBrandChangeImpact(CAMPAIGN, OLD);
    expect(out).toMatchObject({ unchanged: true, queued_sends: 1, blocked_sends: 0 });
    expect(findCtx).not.toHaveBeenCalled();
  });

  it('counts 0 when unsetting the brand, because the gate does not scope unbranded campaigns', async () => {
    findSends.mockResolvedValue([{ lead_id: 1, channel: 'email' }]);
    const out = await previewBrandChangeImpact(CAMPAIGN, { brand_id: null, tenant_id: null });
    expect(out).toMatchObject({ blocked_sends: 0, unchanged: false });
  });

  it('counts each send, not each lead (two queued emails for one lead = 2)', async () => {
    findSends.mockResolvedValue([{ lead_id: 9, channel: 'email' }, { lead_id: 9, channel: 'email' }]);
    const out = await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect(out?.blocked_sends).toBe(2);
    // One lookup for the distinct lead set, not one per send.
    expect(findCtx.mock.calls[0][0].where.lead_id[Object.getOwnPropertySymbols(findCtx.mock.calls[0][0].where.lead_id)[0]]).toEqual([9]);
  });

  it('is read-only: it never writes or cancels anything', async () => {
    findSends.mockResolvedValue([{ lead_id: 1, channel: 'email' }]);
    await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect((CommunicationPreference as unknown as { create: jest.Mock }).create).not.toHaveBeenCalled();
  });

  it('is deterministic: the same preview twice gives the same answer', async () => {
    findSends.mockResolvedValue([{ lead_id: 1, channel: 'email' }, { lead_id: 2, channel: 'voice' }]);
    const a = await previewBrandChangeImpact(CAMPAIGN, NEW);
    const b = await previewBrandChangeImpact(CAMPAIGN, NEW);
    expect(b).toEqual(a);
  });

  it('propagates a database failure instead of reporting 0 (fails closed)', async () => {
    findSends.mockRejectedValue(new Error('connection reset'));
    await expect(previewBrandChangeImpact(CAMPAIGN, NEW)).rejects.toThrow('connection reset');
  });
});
