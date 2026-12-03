/**
 * listGovPipeline drops a contract hidden from management (govContractVisibility), which is what removes it from
 * the admin sidebar, Campus HQ and the pipeline board together, and keeps every other pursuit.
 */
const findAll = jest.fn();
jest.mock('../../../models/GovQualification', () => ({ __esModule: true, default: { findAll: (...a: any[]) => findAll(...a) } }));
jest.mock('../../../models/GovAiVetting', () => ({ __esModule: true, default: { findAll: async () => [] } }));
jest.mock('../govBuildAssignment', () => ({
  listActiveInternsForAssignment: async () => [],
  listAssignableBuilders: async () => [],
}));

import { listGovPipeline } from '../govPipeline';

const rec = (id: string, extra: Record<string, unknown> = {}) => ({
  canonical_opportunity_id: `gws:${id}`, bidding_entity: 'colaberry', decision: 'pending_review', version: 1,
  delivery_project_id: null, requirements_json: { provenance: { title: `Bid ${id}` }, ...extra },
});

describe('listGovPipeline and the hide flag', () => {
  it('skips a hidden pursuit and keeps the rest', async () => {
    findAll.mockResolvedValue([
      rec('a'),
      rec('b', { hiddenFromManagement: { at: '2026-12-03T15:00:00.000Z', by: 'admin-1' } }),
      rec('c'),
    ]);
    const cards = await listGovPipeline('tenant-1');
    expect(cards.map((c) => c.title)).toEqual(['Bid a', 'Bid c']);
  });

  it('keeps everything when nothing is hidden', async () => {
    findAll.mockResolvedValue([rec('a'), rec('b')]);
    expect((await listGovPipeline('tenant-1')).length).toBe(2);
  });
});
