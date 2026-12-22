/**
 * Unsubscribe attribution: an opt-out from the signed link belongs to the campaign email the
 * lead last received within the window, so the per-campaign stop rules can count it.
 */
const seFindOne = jest.fn();
const ioFindOne = jest.fn();
const recordOutcome = jest.fn();

jest.mock('../../../models', () => ({
  ScheduledEmail: { findOne: (...a: any[]) => seFindOne(...a) },
  InteractionOutcome: { findOne: (...a: any[]) => ioFindOne(...a) },
}));
jest.mock('../../interactionService', () => ({ recordOutcome: (...a: any[]) => recordOutcome(...a) }));

import { Op } from 'sequelize';
import {
  ATTRIBUTION_WINDOW_DAYS,
  findUnsubscribeAttribution,
  recordUnsubscribeOutcome,
} from '../unsubscribeAttribution';

const AT = new Date('2026-12-22T12:00:00Z');
const ATTR = { campaignId: 'camp-1', scheduledEmailId: 'se-1', stepIndex: 3 };

beforeEach(() => {
  seFindOne.mockReset();
  ioFindOne.mockReset();
  recordOutcome.mockReset();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('findUnsubscribeAttribution', () => {
  it('returns the most recent sent campaign email inside the window', async () => {
    seFindOne.mockResolvedValue({ id: 'se-1', campaign_id: 'camp-1', step_index: 3 });
    await expect(findUnsubscribeAttribution(42, AT)).resolves.toEqual(ATTR);
    const q = seFindOne.mock.calls[0][0];
    expect(q.where.lead_id).toBe(42);
    expect(q.where.status).toBe('sent');
    expect(q.where.channel).toBe('email');
    expect(q.where.campaign_id[Op.ne]).toBeNull();
    expect(q.where.sent_at[Op.lte]).toEqual(AT);
    expect(AT.getTime() - q.where.sent_at[Op.gt].getTime()).toBe(ATTRIBUTION_WINDOW_DAYS * 86400000);
    expect(q.order).toEqual([['sent_at', 'DESC']]);
  });

  it('returns null when the lead got no campaign email in the window', async () => {
    seFindOne.mockResolvedValue(null);
    await expect(findUnsubscribeAttribution(42, AT)).resolves.toBeNull();
  });

  it('defaults a missing step_index to 0', async () => {
    seFindOne.mockResolvedValue({ id: 'se-1', campaign_id: 'camp-1', step_index: null });
    await expect(findUnsubscribeAttribution(42, AT)).resolves.toEqual({ ...ATTR, stepIndex: 0 });
  });

  it('a DB failure returns null (the opt-out must still happen) and logs an error_class', async () => {
    seFindOne.mockRejectedValue(new Error('connection reset'));
    await expect(findUnsubscribeAttribution(42, AT)).resolves.toBeNull();
    const line = (console.error as jest.Mock).mock.calls[0][0];
    expect(JSON.parse(line)).toMatchObject({ event: 'unsubscribe_attribution_lookup_failed', error_class: 'UpstreamUnavailable' });
  });
});

describe('recordUnsubscribeOutcome', () => {
  it('records an unsubscribed outcome against the campaign email', async () => {
    ioFindOne.mockResolvedValue(null);
    await expect(recordUnsubscribeOutcome(42, ATTR, 'unsub_link')).resolves.toBe(true);
    expect(recordOutcome).toHaveBeenCalledWith({
      lead_id: 42,
      campaign_id: 'camp-1',
      scheduled_email_id: 'se-1',
      channel: 'email',
      step_index: 3,
      outcome: 'unsubscribed',
      metadata: { source: 'unsub_link', attribution: 'last_campaign_email' },
    });
  });

  it('is idempotent: a second opt-out for the same email writes nothing', async () => {
    ioFindOne.mockResolvedValue({ id: 'io-1' });
    await expect(recordUnsubscribeOutcome(42, ATTR, 'unsub_link')).resolves.toBe(false);
    expect(recordOutcome).not.toHaveBeenCalled();
    expect(ioFindOne.mock.calls[0][0].where).toEqual({ scheduled_email_id: 'se-1', outcome: 'unsubscribed' });
  });

  it('a DB failure is logged, not thrown', async () => {
    ioFindOne.mockRejectedValue(new Error('timeout'));
    await expect(recordUnsubscribeOutcome(42, ATTR, 'unsub_link')).resolves.toBe(false);
    expect(JSON.parse((console.error as jest.Mock).mock.calls[0][0]).event).toBe('unsubscribe_outcome_record_failed');
  });
});
