/**
 * seedAlumniCampaigns runs at every backend start. A restart must not revive a finished or
 * paused alumni campaign or reset its ramp (Dec 21, 2026: Alumni Re-Engagement, completed Dec 2,
 * came back "active, ramping, phase 1" after a deploy). First-time seeding still switches on
 * the campaigns it creates.
 */
const findOneSeq = jest.fn();
const findOneCampaign = jest.fn();
const createCampaign = jest.fn();
const initializeRamp = jest.fn();

jest.mock('../../models', () => ({
  FollowUpSequence: { findOne: (...a: unknown[]) => findOneSeq(...a) },
  Campaign: { findOne: (...a: unknown[]) => findOneCampaign(...a) },
  CampaignLead: { findOne: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
  Lead: { findAll: jest.fn().mockResolvedValue([]) },
}));
jest.mock('../campaignService', () => ({ createCampaign: (...a: unknown[]) => createCampaign(...a), enrollLeadsInCampaign: jest.fn() }));
jest.mock('../sequenceService', () => ({ createSequence: jest.fn() }));
jest.mock('../alumniDataService', () => ({ importAlumniAsLeads: async () => ({ created: [], updated: [], skipped: 0, errors: [] }) }));
jest.mock('../autonomousRampService', () => ({ initializeRamp: (...a: unknown[]) => initializeRamp(...a) }));

import { seedAlumniCampaigns } from '../alumniCampaignService';

function campaign(id: string, state: Record<string, unknown>) {
  const c: any = { id, targeting_criteria: {}, ...state };
  c.update = jest.fn(async (patch: Record<string, unknown>) => { Object.assign(c, patch); });
  return c;
}
const patches = (c: any) => c.update.mock.calls.map((x: unknown[]) => x[0]);

beforeEach(() => {
  jest.clearAllMocks();
  findOneSeq.mockResolvedValue({ id: 'seq' });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('seedAlumniCampaigns on restart', () => {
  it('leaves a finished re-engagement and a paused champion exactly as they are', async () => {
    const champion = campaign('champ', { status: 'paused', completed_at: null });
    const reengage = campaign('reeng', { status: 'active', completed_at: new Date('2026-12-02T00:17:06Z') });
    findOneCampaign.mockResolvedValueOnce(champion).mockResolvedValueOnce(reengage);

    await seedAlumniCampaigns('system');

    for (const c of [champion, reengage]) {
      for (const p of patches(c)) {
        expect(p).not.toHaveProperty('started_at');
        expect(p).not.toHaveProperty('ramp_state');
        expect(p.status).not.toBe('active');
      }
    }
    expect(champion.status).toBe('paused');
    expect(initializeRamp).not.toHaveBeenCalled();
  });

  it('does not restart a campaign that is already running', async () => {
    const champion = campaign('champ', { status: 'active' });
    const reengage = campaign('reeng', { status: 'completed' });
    findOneCampaign.mockResolvedValueOnce(champion).mockResolvedValueOnce(reengage);

    await seedAlumniCampaigns('system');

    expect(patches(champion).some((p: any) => 'started_at' in p)).toBe(false);
    expect(reengage.status).toBe('completed');
    expect(initializeRamp).not.toHaveBeenCalled();
  });

  it('switches on and ramps the campaigns it creates on first run', async () => {
    const champion = campaign('champ', { status: 'draft' });
    const reengage = campaign('reeng', { status: 'draft' });
    findOneCampaign.mockResolvedValue(null);
    createCampaign.mockResolvedValueOnce(champion).mockResolvedValueOnce(reengage);

    await seedAlumniCampaigns('system');

    expect(champion.status).toBe('active');
    expect(reengage.status).toBe('active');
    expect(initializeRamp).toHaveBeenCalledWith('champ');
    expect(patches(reengage).some((p: any) => p.ramp_state?.status === 'ramping')).toBe(true);
  });
});
