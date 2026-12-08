/**
 * GV3.3 call sites: each live path hands emitGovEvent exactly ONE event. The emitters run for real (govLiveEvents); the
 * runner, the database, the contract title and the gov lead's needs count are mocked.
 *   needs_answered  resolveProjectNeed (every answer path, Sharath's section included, lands here)
 *   needs_open      govProposalGaps.reconcilePlaceholderGaps when it opens a new need
 * The phase_end call site (the work-tab read) is tested in routes/__tests__/boardGovWorkTabRoutes.test.ts.
 */
const mockEmit = jest.fn(async (..._a: unknown[]) => ({ outcome: 'posted' }));
const mockQuery = jest.fn();
const mockCollect = jest.fn();
const mockLeadNeeds = jest.fn(async (..._a: unknown[]) => [{ key: 'fact:duns' }]);
jest.mock('../govBasecampRunner', () => ({ emitGovEvent: (...a: unknown[]) => mockEmit(...a) }));
const mockTicket = jest.fn(async (..._a: unknown[]): Promise<object | null> => ({ todoId: 'T1', listId: 'L1', bucket: 'B' }));
jest.mock('../../board/ticketStore', () => ({ getTicket: (...a: unknown[]) => mockTicket(...a) }));
jest.mock('../govSharathSectionData', () => ({ leadNeeds: (...a: unknown[]) => mockLeadNeeds(...a) }));
jest.mock('../../../models/DeliveryProject', () => ({ __esModule: true, default: { findByPk: async () => ({ id: 'dp-1', name: 'City of Herriman ERP' }) } }));
jest.mock('../../../models/GovQualification', () => ({ __esModule: true, default: { findOne: async () => null, findAll: async () => [] } }));
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../proposal/collectProjectNeeds', () => ({ collectProjectNeeds: (...a: unknown[]) => mockCollect(...a) }));

import { resolveProjectNeed } from '../proposal/resolveProjectNeed';
import { reconcilePlaceholderGaps } from '../proposal/govProposalGaps';

/** The emitters are fire-and-forget: let their promise chain settle. */
async function settle(): Promise<void> { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); }

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue([]);
  mockCollect.mockResolvedValue([{ key: 'fact:duns', kind: 'fact', ask: 'DUNS?', why: 'w', format: 'text', blocking: 'score', usedIn: [{ docKey: 'cover' }] }]);
});

describe('needs_answered: resolveProjectNeed', () => {
  it('a recorded answer emits once, with what remains for the gov lead', async () => {
    const r = await resolveProjectNeed('dp-1', 'fact:duns', { value: '12-345' }, { email: 'sharath@colaberry.com', canApprove: false });
    expect(r.status).toBe(200);
    await settle();
    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledWith({ type: 'needs_answered', projectId: 'dp-1', contractTitle: 'City of Herriman ERP', remaining: 1 });
  });
  it('a need that is not open emits nothing', async () => {
    const r = await resolveProjectNeed('dp-1', 'fact:other', { value: 'x' }, { email: 'sharath@colaberry.com', canApprove: false });
    expect(r.status).toBe(404);
    await settle();
    expect(mockEmit).not.toHaveBeenCalled();
  });
});

describe('needs_open: reconcilePlaceholderGaps', () => {
  it('a new need emits once', async () => {
    await reconcilePlaceholderGaps('dp-1', 'cover', '<p>[PLACEHOLDER: years in business]</p>');
    await settle();
    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledWith({ type: 'needs_open', projectId: 'dp-1', contractTitle: 'City of Herriman ERP', count: 1 });
  });
  it('no new need (no marker): nothing is emitted', async () => {
    await reconcilePlaceholderGaps('dp-1', 'cover', '<p>All facts filled.</p>');
    await settle();
    expect(mockEmit).not.toHaveBeenCalled();
  });
});

describe('a project with no gov ticket (not a gov contract, or not assigned yet)', () => {
  it('answering its need emits nothing and logs no NoTicket failure', async () => {
    mockTicket.mockResolvedValueOnce(null);
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const r = await resolveProjectNeed('dp-1', 'fact:duns', { value: '12-345' }, { email: 'sharath@colaberry.com', canApprove: false });
    expect(r.status).toBe(200);
    await settle();
    expect(mockEmit).not.toHaveBeenCalled();
    expect(mockTicket).toHaveBeenCalledWith('gov', 'dp-1');
    expect(logSpy.mock.calls.some((c) => /NoTicket|"outcome":"failure"/.test(String(c[0])))).toBe(false);
    logSpy.mockRestore();
  });
});
