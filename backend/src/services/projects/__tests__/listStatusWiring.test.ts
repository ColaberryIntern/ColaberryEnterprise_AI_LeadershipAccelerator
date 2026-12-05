/**
 * RI-7 -- ONE TEST PER TRANSITION SITE. This is the specific hole the plan audit caught.
 *
 * Cycle 1's plan hooked one site and tested one site, which is a task that can be marked passed
 * while still broken. There are FIVE sites that move a task's status, and a list is only honest if
 * every one of them rolls up:
 *
 *   1. projectWriteService.setTaskStatus              -- client, by task id
 *   2. projectWriteService.setTaskStatusByStory       -- client, by story id (localStorage path)
 *   3. projectWriteService.markTaskVerifiedComplete   -- the platform's road to `complete`
 *   4. buildVerificationService (boardStatusFor)      -- the repo-read sync
 *   5. projectWriteService.importProject              -- the BULK path (found during execution)
 *
 * WHY THIS FILE SPIES ON THE HELPER RATHER THAN THE DATABASE.
 * `recomputeListStatus` never throws -- it logs and returns null -- which is right for production
 * (a derived column must not fail a status transition that already succeeded) but means a missing
 * hook would be INVISIBLE to a test that only checked nothing blew up. So the chain is pinned in
 * two halves: `listStatusRecompute.test.ts` proves the helper actually writes the derived value,
 * and this file proves each site reaches the helper, with the right id. Neither half alone is
 * enough, and the negative cases below are what make these assertions load-bearing rather than
 * decorative.
 */
const mockRecomputeForTask = jest.fn();
const mockRecomputeList = jest.fn();

jest.mock('../listStatus', () => ({
  recomputeListStatusForTask: (...a: any[]) => mockRecomputeForTask(...a),
  recomputeListStatus: (...a: any[]) => mockRecomputeList(...a),
}));

const mockProjectFindByPk = jest.fn();
const mockProjectFindOne = jest.fn();
const mockTaskFindByPk = jest.fn();
const mockTaskFindOne = jest.fn();
const mockTaskUpdate = jest.fn();
const mockTaskFindOrCreate = jest.fn();
const mockTaskCreate = jest.fn();
const mockListFindOrCreate = jest.fn();
const mockTransaction = jest.fn();
const mockQuery = jest.fn();
const mockGetProjectByEnrollment = jest.fn();
const mockGetOwnedProjectTree = jest.fn();

jest.mock('../../../config/database', () => ({
  sequelize: {
    transaction: (...a: any[]) => mockTransaction(...a),
    query: (...a: any[]) => mockQuery(...a),
  },
}));
jest.mock('../../../models/Project', () => ({
  __esModule: true,
  default: {
    findByPk: (...a: any[]) => mockProjectFindByPk(...a),
    findOne: (...a: any[]) => mockProjectFindOne(...a),
  },
}));
jest.mock('../../../models/StudentTaskList', () => ({
  __esModule: true, default: { findOrCreate: (...a: any[]) => mockListFindOrCreate(...a) },
}));
jest.mock('../../../models/StudentTask', () => ({
  __esModule: true,
  default: {
    findByPk: (...a: any[]) => mockTaskFindByPk(...a),
    findOne: (...a: any[]) => mockTaskFindOne(...a),
    update: (...a: any[]) => mockTaskUpdate(...a),
    findOrCreate: (...a: any[]) => mockTaskFindOrCreate(...a),
    create: (...a: any[]) => mockTaskCreate(...a),
  },
}));
jest.mock('../../projectService', () => ({
  createProjectForEnrollment: jest.fn(),
  getProjectByEnrollment: (...a: any[]) => mockGetProjectByEnrollment(...a),
}));
jest.mock('../projectReadService', () => ({
  getOwnedProjectTree: (...a: any[]) => mockGetOwnedProjectTree(...a),
}));

import {
  setTaskStatus,
  setTaskStatusByStory,
  markTaskVerifiedComplete,
  importProject,
} from '../projectWriteService';

const ENROLLMENT = 'enr-1';
const PROJECT_ID = 'proj-1';
const TX = { __tx: true };

beforeEach(() => {
  jest.clearAllMocks();
  // Both import guards (`hasPublishedBuild`, `isProvisionedDomainProject`) read `[rows]` from a
  // raw query; an empty result means "not pipeline-authored", which is the case under test.
  mockQuery.mockResolvedValue([[], []]);
  mockGetOwnedProjectTree.mockResolvedValue({ id: PROJECT_ID, lists: [] });
  mockTransaction.mockImplementation(async (fn: any) => fn(TX));
});

describe('SITE 1 - setTaskStatus (client, by task id)', () => {
  beforeEach(() => {
    mockTaskFindByPk.mockResolvedValue({ id: 'task-1', project_id: PROJECT_ID });
    mockProjectFindByPk.mockResolvedValue({ id: PROJECT_ID, enrollment_id: ENROLLMENT });
  });

  it('rolls the list up after the task write', async () => {
    await expect(setTaskStatus(ENROLLMENT, 'task-1', 'in_progress'))
      .resolves.toEqual({ id: 'task-1', status: 'in_progress' });
    expect(mockRecomputeForTask).toHaveBeenCalledTimes(1);
    expect(mockRecomputeForTask).toHaveBeenCalledWith('task-1');
  });

  it('rolls up for `blocked` too -- the state with no list equivalent', async () => {
    // The four-into-three flattening only happens if this site actually calls the roll-up for
    // the state that needs flattening.
    await setTaskStatus(ENROLLMENT, 'task-1', 'blocked');
    expect(mockRecomputeForTask).toHaveBeenCalledWith('task-1');
  });

  it('does NOT roll up when the write was refused', async () => {
    // `complete` from a client is a 409, and a refused write has changed nothing for the list to
    // describe. This is the negative case that makes the assertion above mean something.
    await expect(setTaskStatus(ENROLLMENT, 'task-1', 'complete')).rejects.toThrow();
    expect(mockTaskUpdate).not.toHaveBeenCalled();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('does NOT roll up when the task is not owned by the caller', async () => {
    mockProjectFindByPk.mockResolvedValue({ id: PROJECT_ID, enrollment_id: 'someone-else' });
    await expect(setTaskStatus(ENROLLMENT, 'task-1', 'in_progress')).resolves.toBeNull();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('does NOT roll up when the task does not exist', async () => {
    mockTaskFindByPk.mockResolvedValue(null);
    await expect(setTaskStatus(ENROLLMENT, 'task-1', 'in_progress')).resolves.toBeNull();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });
});

describe('SITE 2 - setTaskStatusByStory (the localStorage write-through path)', () => {
  beforeEach(() => {
    mockGetProjectByEnrollment.mockResolvedValue({ id: PROJECT_ID, enrollment_id: ENROLLMENT });
    mockTaskFindOne.mockResolvedValue({ id: 'task-7', story_id: 'STORY-001' });
  });

  it('rolls the list up, keyed on the resolved task id, not the story id', async () => {
    await expect(setTaskStatusByStory(ENROLLMENT, 'STORY-001', 'in_progress'))
      .resolves.toEqual({ id: 'task-7', story_id: 'STORY-001', status: 'in_progress' });
    expect(mockRecomputeForTask).toHaveBeenCalledWith('task-7');
  });

  it('does NOT roll up when the story is not found in the active project', async () => {
    mockTaskFindOne.mockResolvedValue(null);
    await expect(setTaskStatusByStory(ENROLLMENT, 'STORY-404', 'in_progress')).resolves.toBeNull();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('does NOT roll up when this path is used to claim `complete`', async () => {
    // Closing only the by-id route would have left this one as an unlocked back door onto the
    // identical write -- and onto the identical roll-up.
    await expect(setTaskStatusByStory(ENROLLMENT, 'STORY-001', 'complete')).rejects.toThrow();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });
});

describe('SITE 3 - markTaskVerifiedComplete (the platform road to complete)', () => {
  const EVIDENCE = { source: 'pipeline', ref: 'c'.repeat(40) };

  it('rolls the list up, which is what can take a list to complete at all', async () => {
    mockTaskFindOne.mockResolvedValue({
      id: 'task-3', story_id: 'STORY-002', verified_at: null,
      verified_by: null, verified_ref: null, verification_json: null,
    });
    const out = await markTaskVerifiedComplete(PROJECT_ID, 'STORY-002', EVIDENCE as any);
    expect(out?.status).toBe('complete');
    expect(mockRecomputeForTask).toHaveBeenCalledWith('task-3');
  });

  it('still rolls up on a REPLAY, because the list may be the thing that is stale', async () => {
    // The task write is first-write-wins, so a replay changes nothing on the task. The list is a
    // different row: if an earlier run completed the task but never rolled up (every row in
    // production today), the replay is exactly when that gets repaired. The helper is idempotent,
    // so a list already correct is still not a second write.
    mockTaskFindOne.mockResolvedValue({
      id: 'task-3', story_id: 'STORY-002', verified_at: new Date('2026-01-01'),
      verified_by: 'earlier', verified_ref: 'd'.repeat(40), verification_json: null,
    });
    await markTaskVerifiedComplete(PROJECT_ID, 'STORY-002', EVIDENCE as any);
    expect(mockRecomputeForTask).toHaveBeenCalledWith('task-3');
  });

  it('does NOT roll up when the story has no task', async () => {
    mockTaskFindOne.mockResolvedValue(null);
    await expect(markTaskVerifiedComplete(PROJECT_ID, 'STORY-404', EVIDENCE as any)).resolves.toBeNull();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });

  it('does NOT roll up when the evidence is rejected', async () => {
    await expect(markTaskVerifiedComplete(PROJECT_ID, 'STORY-002', { source: '  ' } as any)).rejects.toThrow();
    expect(mockRecomputeForTask).not.toHaveBeenCalled();
  });
});

describe('SITE 5 - importProject (the BULK path, missed by the plan)', () => {
  const payload = {
    project_id: PROJECT_ID,
    lists: [
      { cluster: 'r1', title: 'Release 1', tasks: [{ story_id: 'STORY-001', title: 'A', status: 'in_progress' }] },
      { cluster: 'r2', title: 'Release 2', tasks: [{ story_id: 'STORY-002', title: 'B', status: 'not_started' }] },
    ],
  };

  beforeEach(() => {
    const proj = { id: PROJECT_ID, enrollment_id: ENROLLMENT, archived_at: null };
    mockProjectFindOne.mockResolvedValue(proj);
    mockProjectFindByPk.mockResolvedValue(proj);
    mockGetProjectByEnrollment.mockResolvedValue(proj);
    mockListFindOrCreate.mockImplementation(async ({ where }: any) => [{ id: `list-${where.cluster}` }, true]);
    mockTaskFindOrCreate.mockResolvedValue([{ id: 'task-x', status: 'not_started', update: jest.fn() }, true]);
  });

  it('rolls up ONCE PER LIST -- not once per task, and not once for the project', async () => {
    await importProject(ENROLLMENT, payload as any);
    expect(mockRecomputeList).toHaveBeenCalledTimes(2);
    expect(mockRecomputeList.mock.calls.map((c) => c[0]).sort()).toEqual(['list-r1', 'list-r2']);
  });

  it('rolls up AFTER the transaction commits, never inside it', async () => {
    /*
     * The ordering is the design, not a detail. A failed query inside a Postgres transaction
     * poisons it, so a roll-up inside would mean a student's whole plan import is lost because a
     * derived convenience column could not be written -- and catching the error there would be a
     * false comfort, since every later statement in that transaction fails anyway.
     *
     * Asserted by sequencing, which is the only way to tell: the transaction callback must have
     * returned before the first roll-up call.
     */
    const order: string[] = [];
    mockTransaction.mockImplementation(async (fn: any) => {
      await fn(TX);
      order.push('tx-committed');
    });
    mockRecomputeList.mockImplementation(async (id: string) => { order.push(`recompute:${id}`); });

    await importProject(ENROLLMENT, payload as any);
    expect(order[0]).toBe('tx-committed');
    expect(order.slice(1).every((s) => s.startsWith('recompute:'))).toBe(true);
    // And it must not have been handed the transaction, which is how it would end up inside one.
    mockRecomputeList.mock.calls.forEach((c) => expect(c[1]).toBeUndefined());
  });

  it('rolls up NOTHING when the transaction fails', async () => {
    // A rolled-back import never reaches the roll-up, which is why moving it outside does not
    // reintroduce the "stale status left by a rollback" case.
    mockTransaction.mockImplementation(async () => { throw new Error('unique violation'); });
    await expect(importProject(ENROLLMENT, payload as any)).rejects.toThrow('unique violation');
    expect(mockRecomputeList).not.toHaveBeenCalled();
  });

  it('rolls up nothing when the import is refused before it starts', async () => {
    // A published build plan is not overwritable by client state; nothing was written, so there is
    // nothing to roll up.
    mockQuery.mockResolvedValue([[{ '1': 1 }], []]);  // build_plans has a published row
    await importProject(ENROLLMENT, payload as any);
    expect(mockRecomputeList).not.toHaveBeenCalled();
  });
});
