const query = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a) } }));
const evaluateConsent = jest.fn();
jest.mock('../../services/consentService', () => ({ evaluateConsent: (...a: unknown[]) => evaluateConsent(...a) }));

import { runHeal, revertHeal, findCandidates } from '../healEventReminderSms';

const rows = [
  { id: 'p1', lead_id: 1, tenant_id: 't', brand_id: 'b', phone: '+15550000001' },
  { id: 'p2', lead_id: 2, tenant_id: 't', brand_id: 'b', phone: '+15550000002' },
  { id: 'p3', lead_id: 3, tenant_id: 't', brand_id: 'b', phone: null },
];

beforeEach(() => jest.clearAllMocks());

describe('healEventReminderSms', () => {
  it('only selects system-written event_reminder rows whose texts are off', async () => {
    query.mockResolvedValueOnce([]);
    await findCandidates();
    const [sql, opts] = query.mock.calls[0];
    expect(String(sql)).toMatch(/cp\.source LIKE :prefix AND cp\.sms_allowed IS FALSE/);
    expect((opts as any).replacements).toEqual({ category: 'event_reminder', prefix: 'open_house_registration%' });
  });

  it('dry run counts who is eligible and writes nothing', async () => {
    query.mockResolvedValueOnce(rows);
    evaluateConsent.mockImplementation(async ({ leadId }: any) => ({ verdict: leadId === 1 ? 'allow' : 'deny' }));
    const r = await runHeal(false);
    expect(r).toEqual({ candidates: 3, eligible: 1, upgraded: 0, upgradedIds: [] });
    expect(query).toHaveBeenCalledTimes(1); // the SELECT only
  });

  it('apply upgrades exactly the eligible rows and reports their ids for revert', async () => {
    query.mockResolvedValueOnce(rows).mockResolvedValue([undefined, 1]);
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });
    const r = await runHeal(true);
    expect(r.candidates).toBe(3);
    expect(r.eligible).toBe(2); // p3 has no phone
    expect(r.upgradedIds).toEqual(['p1', 'p2']);
  });

  it('a second run is a no-op (nothing left to select)', async () => {
    query.mockResolvedValueOnce([]);
    expect(await runHeal(true)).toEqual({ candidates: 0, eligible: 0, upgraded: 0, upgradedIds: [] });
  });

  it('a row that changed under us (guarded UPDATE hits 0) is not counted', async () => {
    query.mockResolvedValueOnce([rows[0]]).mockResolvedValueOnce([undefined, 0]);
    evaluateConsent.mockResolvedValue({ verdict: 'allow' });
    const r = await runHeal(true);
    expect(r.eligible).toBe(1);
    expect(r.upgraded).toBe(0);
  });

  it('revert sets exactly those rows back, and only while still system-written and on', async () => {
    query.mockResolvedValueOnce([undefined, 2]);
    expect(await revertHeal(['p1', 'p2'])).toBe(2);
    const [sql, opts] = query.mock.calls[0];
    expect(String(sql)).toMatch(/SET sms_allowed = FALSE/);
    expect(String(sql)).toMatch(/sms_allowed IS TRUE AND source LIKE :prefix/);
    expect((opts as any).replacements.ids).toEqual(['p1', 'p2']);
  });

  it('revert of an empty list does nothing', async () => {
    expect(await revertHeal([])).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
