import { toCardView } from '../cardPerformanceView';
import { SAMPLE_VIEW } from '../cardPerformanceSample';
import { NO_COMMISSION, NO_REVENUE, packLabels } from '../cardPerformancePackView';
import { liveReport, packReport } from '../__fixtures__/cardPerformanceReport';

describe('SP2.3 pack and partner view', () => {
  it('builds the By pack and By partner lines in funnel order, with words for missing money', () => {
    const v = toCardView(packReport());
    expect(v.packs).toEqual([{ key: 'sample-pack', industry: 'Sample industry', sources: 2, visits: 9, demos: 5, contacts: 3, leads: 2, customers: 1, revenue: NO_REVENUE }]);
    expect(v.partners.map((p) => [p.name, p.pack, p.visits, p.demos, p.contacts, p.leads, p.customers, p.commission])).toEqual([
      ['Sample Partner', 'Sample industry', 4, 2, 1, 1, 1, '$12.34'],
      ['Second Partner', 'Sample industry', 0, 0, 0, 0, 0, NO_COMMISSION],
    ]);
    expect(v.commissionNote).toBe('Commission owed is every unpaid commission recorded for a partner.');
  });

  it('labels the pack and partner of each source, and leaves card sources blank', () => {
    const v = toCardView(packReport());
    expect(v.sources.find((s) => s.id === 's3')).toMatchObject({ pack: 'Sample industry', partner: 'Sample Partner' });
    expect(v.sources.find((s) => s.id === 's1')).toMatchObject({ pack: '', partner: '' });
    expect(v.total).toMatchObject({ pack: '', partner: '' });
  });

  it('an older server (no packs, partners or commission definition) still renders, empty', () => {
    const v = toCardView(liveReport());
    expect([v.packs, v.partners]).toEqual([[], []]);
    expect(v.commissionNote).toMatch(/unpaid commission/);
  });

  it('a pack or partner the rows do not name falls back to the slug or "Partner", never blank', () => {
    const l = packLabels(liveReport());
    expect(l.packOf({ pack_slug: 'unknown-pack' })).toBe('unknown-pack');
    expect(l.partnerOf({ partner_profile_id: 'p-x' })).toBe('Partner');
    expect(l.packOf({ pack_slug: null })).toBe('');
  });

  it('the sample preview carries invented pack and partner rows, and the approved source rows are unchanged', () => {
    expect(SAMPLE_VIEW.packs.length).toBeGreaterThan(0);
    expect(SAMPLE_VIEW.partners.every((p) => p.name.startsWith('Sample'))).toBe(true);
    expect(SAMPLE_VIEW.sources.every((s) => s.pack === '' && s.partner === '')).toBe(true);
  });
});
