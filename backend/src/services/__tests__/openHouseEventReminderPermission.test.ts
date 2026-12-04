/**
 * 2026-12-04: the texting decision on a system-written event_reminder row was frozen at
 * sign-up. 85 Dec 3 day-of texts were cancelled for people whose consent allowed texting.
 * These cells pin the re-evaluation: system rows only, only ever ON, only with consent.
 */
const query = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
const setBrandPreference = jest.fn();
jest.mock('../../modules/communications/brandPreferenceGate', () => ({ setBrandPreference: (...a: unknown[]) => setBrandPreference(...a) }));
const evaluateConsent = jest.fn();
jest.mock('../consentService', () => ({ evaluateConsent: (...a: unknown[]) => evaluateConsent(...a) }));

import { grantEventReminderPermission, isSystemWrittenSource, EVENT_REMINDER_CATEGORY } from '../openHouseEventReminderPermission';

const campaignRow = [{ tenant_id: 't', brand_id: 'b', category: EVENT_REMINDER_CATEGORY, phone: '+16825550100' }];
const isUpdate = (call: unknown[]) => /UPDATE communication_preferences/.test(String(call[0]));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('isSystemWrittenSource', () => {
  it('recognises the sign-up source and the one-off script variant', () => {
    expect(isSystemWrittenSource('open_house_registration')).toBe(true);
    expect(isSystemWrittenSource('open_house_registration_event_reminder')).toBe(true);
  });
  it('treats anything else, including empty, as the person\'s own', () => {
    for (const s of ['preference_center', 'unsubscribe', 'admin', '', null, undefined, 'x_open_house_registration']) {
      expect(isSystemWrittenSource(s as any)).toBe(false);
    }
  });
});

describe('grantEventReminderPermission on an existing row', () => {
  it('turns texts ON for a system row when consent allows now', async () => {
    query
      .mockResolvedValueOnce(campaignRow)
      .mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: false }])
      .mockResolvedValueOnce([undefined, 1]);
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });

    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('upgraded_sms');
    const upd = query.mock.calls.find(isUpdate)!;
    expect(String(upd[0])).toMatch(/SET sms_allowed = TRUE/);
    expect(String(upd[0])).toMatch(/sms_allowed IS FALSE AND source LIKE :sourcePrefix/);
    expect((upd[1] as any).replacements.sourcePrefix).toBe('open_house_registration%');
    expect(setBrandPreference).not.toHaveBeenCalled(); // never rewrites the whole row
  });

  it('leaves a system row OFF when consent does not allow texting', async () => {
    query.mockResolvedValueOnce(campaignRow).mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: false }]);
    evaluateConsent.mockResolvedValue({ verdict: 'deny' });
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('kept_existing');
    expect(query.mock.calls.some(isUpdate)).toBe(false);
  });

  it('never touches a row the person wrote, even with consent', async () => {
    query.mockResolvedValueOnce(campaignRow).mockResolvedValueOnce([{ source: 'preference_center', sms_allowed: false }]);
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('kept_existing');
    expect(query.mock.calls.some(isUpdate)).toBe(false);
    expect(evaluateConsent).not.toHaveBeenCalled();
  });

  it('never downgrades: a row already ON is left alone', async () => {
    query.mockResolvedValueOnce(campaignRow).mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: true }]);
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('kept_existing');
    expect(query.mock.calls.some(isUpdate)).toBe(false);
  });

  it('is idempotent: when the guarded UPDATE changes nothing it reports kept_existing', async () => {
    query
      .mockResolvedValueOnce(campaignRow)
      .mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: false }])
      .mockResolvedValueOnce([undefined, 0]);
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('kept_existing');
  });

  it('a lead with no phone is never upgraded', async () => {
    query.mockResolvedValueOnce([{ ...campaignRow[0], phone: null }]).mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: false }]);
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('kept_existing');
    expect(evaluateConsent).not.toHaveBeenCalled();
  });

  it('never throws when the UPDATE fails', async () => {
    query
      .mockResolvedValueOnce(campaignRow)
      .mockResolvedValueOnce([{ source: 'open_house_registration', sms_allowed: false }])
      .mockRejectedValueOnce(new Error('db down'));
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });
    await expect(grantEventReminderPermission('c', 7)).resolves.toBe('failed');
  });
});
// The re-export from openHouseCountdown is covered by oh1sOpenHouseRunAudit.test.ts, which imports through it.
