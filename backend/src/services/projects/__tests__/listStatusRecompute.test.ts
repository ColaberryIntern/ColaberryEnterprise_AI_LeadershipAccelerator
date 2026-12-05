/**
 * RI-7 -- the half of the chain that WRITES.
 *
 * `deriveListStatus` is tested purely next door. This file tests the persistence around it: that
 * the write happens when the value moves, that it does NOT happen when it has not (which is what
 * makes re-running safe), and that a failure is logged and swallowed rather than turned into a
 * failed status transition.
 *
 * Only the two models are mocked -- `listStatus.ts` imports them directly rather than through
 * `models/index.ts`, so there is no association graph to stand up here.
 */
const mockListFindByPk = jest.fn();
const mockTaskFindByPk = jest.fn();
const mockTaskFindAll = jest.fn();

jest.mock('../../../models/StudentTaskList', () => ({
  __esModule: true,
  default: { findByPk: (...a: any[]) => mockListFindByPk(...a) },
}));
jest.mock('../../../models/StudentTask', () => ({
  __esModule: true,
  default: {
    findByPk: (...a: any[]) => mockTaskFindByPk(...a),
    findAll: (...a: any[]) => mockTaskFindAll(...a),
  },
}));

import { recomputeListStatus, recomputeListStatusForTask } from '../listStatus';

/** A list row with a spyable `update`, the way Sequelize hands one back. */
const listRow = (status: string) => ({ id: 'list-1', status, update: jest.fn() });

let warn: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('recomputeListStatus', () => {
  it('writes the derived status when it differs from the stored one', async () => {
    const row = listRow('not_started');
    mockListFindByPk.mockResolvedValue(row);
    mockTaskFindAll.mockResolvedValue([{ status: 'in_progress' }, { status: 'not_started' }]);

    await expect(recomputeListStatus('list-1')).resolves.toBe('in_progress');
    expect(row.update).toHaveBeenCalledTimes(1);
    expect(row.update).toHaveBeenCalledWith({ status: 'in_progress' });
  });

  it('writes NOTHING when the stored status is already right -- the idempotency guarantee', async () => {
    // This is what makes the hook safe to call on every transition and the backfill safe to
    // re-run: the second run is not a second write, so updated_at does not churn.
    const row = listRow('in_progress');
    mockListFindByPk.mockResolvedValue(row);
    mockTaskFindAll.mockResolvedValue([{ status: 'in_progress' }]);

    await expect(recomputeListStatus('list-1')).resolves.toBe('in_progress');
    expect(row.update).not.toHaveBeenCalled();
  });

  it('carries a list all the way to complete, and back down when a task reopens', async () => {
    const up = listRow('in_progress');
    mockListFindByPk.mockResolvedValue(up);
    mockTaskFindAll.mockResolvedValue([{ status: 'complete' }, { status: 'complete' }]);
    await expect(recomputeListStatus('list-1')).resolves.toBe('complete');
    expect(up.update).toHaveBeenCalledWith({ status: 'complete' });

    // A list is DERIVED, not latched. The latch lives on the task (`verified_at`); if a task's
    // status legitimately moves off complete, the list must stop claiming complete too.
    const down = listRow('complete');
    mockListFindByPk.mockResolvedValue(down);
    mockTaskFindAll.mockResolvedValue([{ status: 'complete' }, { status: 'in_progress' }]);
    await expect(recomputeListStatus('list-1')).resolves.toBe('in_progress');
    expect(down.update).toHaveBeenCalledWith({ status: 'in_progress' });
  });

  it('reads only its OWN tasks, scoped by task_list_id', async () => {
    const row = listRow('not_started');
    mockListFindByPk.mockResolvedValue(row);
    mockTaskFindAll.mockResolvedValue([]);
    await recomputeListStatus('list-1');
    expect(mockTaskFindAll).toHaveBeenCalledWith(
      expect.objectContaining({ where: { task_list_id: 'list-1' } }),
    );
  });

  it('does nothing for a missing id or a list that is not there', async () => {
    await expect(recomputeListStatus(null)).resolves.toBeNull();
    await expect(recomputeListStatus('')).resolves.toBeNull();
    expect(mockListFindByPk).not.toHaveBeenCalled();

    mockListFindByPk.mockResolvedValue(null);
    await expect(recomputeListStatus('gone')).resolves.toBeNull();
    expect(mockTaskFindAll).not.toHaveBeenCalled();
  });

  it('SWALLOWS a database failure, and logs it as a structured event', async () => {
    // A status transition that already succeeded must not be reported as failed because a derived
    // column could not be written. But it must not vanish either -- hence the log line.
    mockListFindByPk.mockRejectedValue(Object.assign(new Error('connection lost'), { name: 'SequelizeConnectionError' }));
    await expect(recomputeListStatus('list-1')).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(warn.mock.calls[0][0] as string);
    expect(logged.event).toBe('list_status_recompute_failed');
    expect(logged.outcome).toBe('failure');
    expect(logged.error_class).toBe('SequelizeConnectionError');
    expect(logged.context.listId).toBe('list-1');
  });
});

describe('recomputeListStatusForTask', () => {
  it('finds the task\'s list and recomputes it', async () => {
    mockTaskFindByPk.mockResolvedValue({ id: 'task-1', task_list_id: 'list-9' });
    const row = listRow('not_started');
    mockListFindByPk.mockResolvedValue(row);
    mockTaskFindAll.mockResolvedValue([{ status: 'complete' }]);

    await expect(recomputeListStatusForTask('task-1')).resolves.toBe('complete');
    expect(mockListFindByPk).toHaveBeenCalledWith('list-9');
    expect(row.update).toHaveBeenCalledWith({ status: 'complete' });
  });

  it('treats a task with NO list as a no-op, not an error', async () => {
    // Legitimate: several creation paths write project_id only. No log line either -- this is
    // normal, and logging it would bury the failures that matter.
    mockTaskFindByPk.mockResolvedValue({ id: 'task-1', task_list_id: null });
    await expect(recomputeListStatusForTask('task-1')).resolves.toBeNull();
    expect(mockListFindByPk).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('does nothing for a missing id or a task that is not there', async () => {
    await expect(recomputeListStatusForTask(undefined)).resolves.toBeNull();
    expect(mockTaskFindByPk).not.toHaveBeenCalled();

    mockTaskFindByPk.mockResolvedValue(null);
    await expect(recomputeListStatusForTask('gone')).resolves.toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('swallows and logs a failure looking the task up', async () => {
    mockTaskFindByPk.mockRejectedValue(new Error('boom'));
    await expect(recomputeListStatusForTask('task-1')).resolves.toBeNull();
    const logged = JSON.parse(warn.mock.calls[0][0] as string);
    expect(logged.event).toBe('list_status_recompute_failed');
    expect(logged.context.taskId).toBe('task-1');
  });
});
