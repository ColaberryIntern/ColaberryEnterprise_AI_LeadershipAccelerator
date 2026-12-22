import { seedMayActivate } from '../alumniSeedActivation';

describe('seedMayActivate (alumni seed runs at every backend start)', () => {
  it('switches on a campaign it just created (createCampaign starts it as draft)', () => {
    expect(seedMayActivate({ status: 'draft' })).toBe(true);
    expect(seedMayActivate({ status: null })).toBe(true);
    expect(seedMayActivate({})).toBe(true);
  });

  it('never revives a finished campaign: the Dec 21 Alumni Re-Engagement case', () => {
    expect(seedMayActivate({ status: 'completed' })).toBe(false);
    // What prod held after the restart: status active, but completed on Dec 2.
    expect(seedMayActivate({ status: 'active', completed_at: '2026-12-02T00:17:06Z' })).toBe(false);
    expect(seedMayActivate({ status: 'draft', completed_at: new Date('2026-12-02') })).toBe(false);
  });

  it('leaves paused, archived and cancelled campaigns alone (an operator decided)', () => {
    for (const status of ['paused', 'archived', 'cancelled', 'PAUSED']) expect(seedMayActivate({ status })).toBe(false);
    expect(seedMayActivate({ status: 'draft', archived_at: '2026-11-01T00:00:00Z' })).toBe(false);
  });

  it('does not restart an already-active campaign (no new started_at, no ramp reset)', () => {
    expect(seedMayActivate({ status: 'active' })).toBe(false);
  });

  it('is false for a missing campaign and gives the same answer every time', () => {
    expect(seedMayActivate(null)).toBe(false);
    expect(seedMayActivate(undefined)).toBe(false);
    const c = { status: 'draft' };
    expect(seedMayActivate(c)).toBe(seedMayActivate(c));
  });
});
