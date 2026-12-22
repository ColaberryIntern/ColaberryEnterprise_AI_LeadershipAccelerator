/**
 * listGovPipeline is the step that joins a project's active builders to its contract card. The helpers and the sidebar
 * filter have their own tests; without this one, dropping `staffBuilders` here hides a staff-built contract from the
 * admin sidebar with every other test still green.
 */
const roster = jest.fn();
const builders = jest.fn();
const identities = jest.fn();
const heads = jest.fn();
const head = (decision: string) => ({
  canonical_opportunity_id: 'gws:a', bidding_entity: 'colaberry', decision, version: 1,
  delivery_project_id: 'dp-1', requirements_json: { provenance: { title: 'Bid a' } },
});
jest.mock('../../../models/GovQualification', () => ({ __esModule: true, default: { findAll: (...a: any[]) => heads(...a) } }));
jest.mock('../../../models/GovAiVetting', () => ({ __esModule: true, default: { findAll: async () => [] } }));
jest.mock('../../../models/ContractTrack', () => ({ __esModule: true, default: { findOne: async () => null } }));
jest.mock('../../../models/StudentTask', () => ({ __esModule: true, default: { findAll: async () => [] } }));
jest.mock('../../../models/PlatformIdentity', () => ({ __esModule: true, default: { findAll: (...a: any[]) => identities(...a) } }));
jest.mock('../govBuildAssignment', () => ({
  listActiveInternsForAssignment: (...a: any[]) => roster(...a),
  listAssignableBuilders: (...a: any[]) => builders(...a),
}));

import { listGovPipeline } from '../govPipeline';

const STAFF = { identityId: 'staff-1', email: 'sam@example.com', roles: ['associate_builder'] };
const INTERN = { identityId: 'intern-1', email: 'ivy@example.com', roles: ['associate_builder'] };
const ROSTER_INTERN = { identityId: 'intern-1', name: 'Ivy Intern', email: 'ivy@example.com' };

describe('listGovPipeline puts staff builders on the card', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    heads.mockResolvedValue([head('approved_bid_pursuit')]);
    roster.mockResolvedValue([ROSTER_INTERN]);
    builders.mockResolvedValue([STAFF]);
    identities.mockResolvedValue([{ id: 'staff-1', display_name: 'Sam Staff' }]);
  });
  afterEach(() => warn.mockRestore());
  const staffOnCard = [{ identityId: 'staff-1', name: 'Sam Staff', email: 'sam@example.com' }];

  it('lists a builder who is not on the intern roster as staff, and does not count them as an intern', async () => {
    const [card] = await listGovPipeline('t');
    expect(builders).toHaveBeenCalledWith('dp-1');
    expect(card.staffBuilders).toEqual(staffOnCard);
    expect(card.hasActiveIntern).toBe(false);
  });

  it('separates an intern from a staff builder on the same contract', async () => {
    builders.mockResolvedValue([STAFF, INTERN]);
    const [card] = await listGovPipeline('t');
    expect(card.staffBuilders).toEqual(staffOnCard);
    expect(card.assignedInterns.map((i) => i.name)).toEqual(['Ivy Intern']);
    expect(card.hasActiveIntern).toBe(true);
  });

  it('still lists staff builders when the intern roster is empty', async () => {
    roster.mockResolvedValue([]);
    expect((await listGovPipeline('t'))[0].staffBuilders).toEqual(staffOnCard);
  });

  it('still lists every builder when the intern roster cannot be read', async () => {
    roster.mockRejectedValue(new Error('roster down'));
    builders.mockResolvedValue([STAFF, INTERN]);
    const [card] = await listGovPipeline('t');
    expect(card.staffBuilders.map((s) => s.identityId)).toEqual(['staff-1', 'intern-1']);
    expect(card.hasActiveIntern).toBe(false);
  });

  it('falls back to the email when the name lookup fails, and logs it', async () => {
    identities.mockRejectedValue(new Error('db down'));
    expect((await listGovPipeline('t'))[0].staffBuilders[0].name).toBe('sam');
    expect(String(warn.mock.calls[0][0])).toContain('gov_pipeline_staff_names_failed');
  });

  // "Not bidding" revokes interns only, so a staff builder's row outlives the cancel. The card must still drop them,
  // or a cancelled staff-built contract stays in the admin sidebar until its close date.
  it('lists no staff builders on a passed-on (no_bid) pursuit, so it leaves the sidebar', async () => {
    heads.mockResolvedValue([head('no_bid')]);
    const [card] = await listGovPipeline('t');
    expect(card.stage).toBe('passed');
    expect(card.staffBuilders).toEqual([]);
    expect(card.hasActiveIntern).toBe(false);
  });

  it('still lists staff builders on a pursuit that is being qualified, before approval', async () => {
    heads.mockResolvedValue([head('needs_evidence')]);
    expect((await listGovPipeline('t'))[0].staffBuilders).toEqual(staffOnCard);
  });

  it('keeps the card, with no owners, when the builder lookup fails, and logs it', async () => {
    builders.mockRejectedValue(new Error('db down'));
    const [card] = await listGovPipeline('t');
    expect(card.title).toBe('Bid a');
    expect(card.staffBuilders).toEqual([]);
    expect(String(warn.mock.calls[0][0])).toContain('gov_pipeline_builders_failed');
  });
});
