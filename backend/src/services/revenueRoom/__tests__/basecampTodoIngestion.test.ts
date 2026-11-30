jest.mock('../evidenceLinkService', () => {
  // `EvidenceLinkRejected` must be a real class here, because the orchestrator uses
  // `instanceof` to decide how to describe a rejection. A plain jest.fn() in its place would
  // make that branch dead in the tests and alive in production.
  class EvidenceLinkRejected extends Error {
    readonly error_class = 'ValidationError';
  }
  return { EvidenceLinkRejected, linkEvidence: jest.fn(), validateLink: jest.fn() };
});
jest.mock('../revenueIngestionService', () => ({
  startRun: jest.fn(),
  finishRun: jest.fn(),
  getEffectiveMap: jest.fn(),
}));
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));

import type { IngestibleTodo, InitiativeMapEntry } from '../basecampInitiativeMap';
import {
  runBasecampTodoIngestion,
  statusFor,
} from '../basecampTodoIngestion';
import { EvidenceLinkRejected, linkEvidence } from '../evidenceLinkService';
import { finishRun, getEffectiveMap, startRun } from '../revenueIngestionService';
import { sequelize } from '../../../config/database';

/**
 * R5 - the orchestrator's four failure paths, and the status rule.
 *
 * ONLY THE QUERY IS MOCKED, not `readIngestibleTodos`.
 *
 * The obvious setup is `jest.spyOn(ingestion, 'readIngestibleTodos')`, and it silently does
 * nothing: compiled to CommonJS, the orchestrator's call resolves the module-local binding
 * rather than the exports object, so the real function runs and the spy records nothing. Every
 * assertion below would then pass against an unmocked database. Mocking `sequelize.query`
 * avoids that trap and has the better property anyway: the row-to-`IngestibleTodo` mapping is
 * exercised for real, including the string coercion of Basecamp's bigint ids.
 */
const MAP: InitiativeMapEntry[] = [{
  kind: 'todolist',
  id: 'L1',
  label: 'A declared list',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_partner_delivered',
  relation: 'discussed',
  confidence: 0.9,
  evidence: 'declared for the purposes of this test, at a realistic length',
  source: 'seed',
}];

const todo = (id: string, over: Partial<IngestibleTodo> = {}): IngestibleTodo => ({
  bcId: id,
  projectId: 'P1',
  todolistId: 'L1',
  todolistName: 'A declared list',
  projectName: 'A project',
  title: `Todo ${id}`,
  appUrl: `https://3.basecamp.com/t/${id}`,
  status: 'active',
  createdAt: new Date('2026-11-01T12:00:00Z'),
  ...over,
});

/** Database rows, in the shape the real query returns them. */
const rowFor = (t: IngestibleTodo) => ({
  // Basecamp ids arrive as numbers often enough to matter: the service coerces, and that
  // coercion is what keeps `source_id` stable across runs.
  bc_id: Number(t.bcId) || t.bcId,
  project_id: t.projectId,
  todolist_id: t.todolistId,
  todolist_name: t.todolistName,
  project_name: t.projectName,
  title: t.title,
  status: t.status,
  bc_app_url: t.appUrl,
  bc_created_at: t.createdAt,
});

const mirrorHolds = (todos: IngestibleTodo[]): void => {
  (sequelize.query as jest.Mock).mockResolvedValue(todos.map(rowFor));
};

beforeEach(() => {
  jest.clearAllMocks();
  (startRun as jest.Mock).mockResolvedValue('run-1');
  (finishRun as jest.Mock).mockResolvedValue(undefined);
  (getEffectiveMap as jest.Mock).mockResolvedValue(MAP);
  (linkEvidence as jest.Mock).mockResolvedValue({
    created: true, blockedByUnlink: false, id: 'link-1',
  });
  mirrorHolds([todo('1')]);
});

describe('the status rule', () => {
  it('is success only when nothing was refused and nothing was truncated', () => {
    expect(statusFor({ rejected: 0, truncated: false, failed: false })).toBe('success');
  });

  /** A run that refused some of its work must not get to report success. */
  it('is partial when anything was rejected', () => {
    expect(statusFor({ rejected: 1, truncated: false, failed: false })).toBe('partial');
  });

  it('is partial when the cap stopped it short', () => {
    expect(statusFor({ rejected: 0, truncated: true, failed: false })).toBe('partial');
  });

  it('is failed when the read failed, whatever else is true', () => {
    expect(statusFor({ rejected: 0, truncated: false, failed: true })).toBe('failed');
    expect(statusFor({ rejected: 5, truncated: true, failed: true })).toBe('failed');
  });
});

describe('the happy path', () => {
  it('links the declared todo and records a success', () => {
    return runBasecampTodoIngestion('manual').then((res) => {
      expect(res.status).toBe('success');
      expect(res.createdLinks).toBe(1);
      expect(linkEvidence).toHaveBeenCalledTimes(1);
      expect(finishRun).toHaveBeenCalledWith('run-1', expect.objectContaining({
        status: 'success', createdLinks: 1,
      }));
    });
  });

  it('opens the run row before doing any work, so a crash still leaves a trace', async () => {
    await runBasecampTodoIngestion('cron');
    expect(startRun).toHaveBeenCalledWith('basecamp_todo', 'cron', expect.any(String));
  });

  it('carries one correlation id for the whole run', async () => {
    const res = await runBasecampTodoIngestion('manual');
    expect(res.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect((startRun as jest.Mock).mock.calls[0][2]).toBe(res.correlationId);
  });
});

describe('failure path 1: the mirror read fails', () => {
  beforeEach(() => {
    (sequelize.query as jest.Mock).mockRejectedValue(
      Object.assign(new Error('connection terminated'), {
        error_class: 'UpstreamUnavailable',
      }),
    );
  });

  it('records a failed run with its error class and links nothing', async () => {
    const res = await runBasecampTodoIngestion('cron');
    expect(res.status).toBe('failed');
    expect(res.errorClass).toBe('UpstreamUnavailable');
    expect(res.createdLinks).toBe(0);
    expect(linkEvidence).not.toHaveBeenCalled();
  });

  /**
   * The assertion the whole ticket turns on. The run row is what stops every empty timeline
   * downstream claiming to be a measured zero, so a failed read that forgot to write it would
   * leave the Room confidently reporting nothing happened.
   */
  it('still closes the run row, because that row is what makes the failure visible', async () => {
    await runBasecampTodoIngestion('cron');
    expect(finishRun).toHaveBeenCalledWith('run-1', expect.objectContaining({
      status: 'failed',
    }));
  });

  it('does not throw: a thrown scheduled job loses the reason', async () => {
    await expect(runBasecampTodoIngestion('cron')).resolves.toMatchObject({ status: 'failed' });
  });
});

describe('failure path 2: one link is refused', () => {
  it('keeps going and ends partial rather than losing the other links', async () => {
    mirrorHolds([todo('1'), todo('2'), todo('3')]);
    (linkEvidence as jest.Mock)
      .mockResolvedValueOnce({ created: true, blockedByUnlink: false, id: 'a' })
      .mockRejectedValueOnce(new EvidenceLinkRejected('initiative_key "typo" is not known'))
      .mockResolvedValueOnce({ created: true, blockedByUnlink: false, id: 'c' });

    const res = await runBasecampTodoIngestion('manual');
    expect(res.status).toBe('partial');
    expect(res.createdLinks).toBe(2);
    expect(res.rejected).toBe(1);
    expect(res.errorSummary).toContain('not known');
  });

  it('does not repeat one reason once per rejected row', async () => {
    mirrorHolds(Array.from({ length: 12 }, (_, i) => todo(String(i))));
    (linkEvidence as jest.Mock).mockRejectedValue(new EvidenceLinkRejected('same reason'));
    const res = await runBasecampTodoIngestion('manual');
    expect(res.rejected).toBe(12);
    expect(res.errorSummary).toBe('same reason');
  });
});

describe('failure path 3: a human unlinked it', () => {
  it('counts the refusal separately and does NOT call it an error', async () => {
    // R3 rule 2 working exactly as designed. A job that logged this as breakage would teach
    // whoever reads the panel that Ali's corrections are failures.
    (linkEvidence as jest.Mock).mockResolvedValue({
      created: false, blockedByUnlink: true, id: 'old',
    });
    const res = await runBasecampTodoIngestion('manual');
    expect(res.blockedByUnlink).toBe(1);
    expect(res.rejected).toBe(0);
    expect(res.status).toBe('success');
    expect(res.errorClass).toBeNull();
  });
});

describe('idempotency, reported rather than assumed', () => {
  it('reports an existing link as already linked, not as created', async () => {
    (linkEvidence as jest.Mock).mockResolvedValue({
      created: false, blockedByUnlink: false, id: 'existing',
    });
    const res = await runBasecampTodoIngestion('manual');
    expect(res.createdLinks).toBe(0);
    expect(res.alreadyLinked).toBe(1);
    expect(res.status).toBe('success');
  });

  it('a second identical run creates nothing more', async () => {
    (linkEvidence as jest.Mock)
      .mockResolvedValueOnce({ created: true, blockedByUnlink: false, id: 'x' })
      .mockResolvedValue({ created: false, blockedByUnlink: false, id: 'x' });
    const first = await runBasecampTodoIngestion('manual');
    const second = await runBasecampTodoIngestion('manual');
    expect(first.createdLinks).toBe(1);
    expect(second.createdLinks).toBe(0);
    expect(second.alreadyLinked).toBe(1);
  });
});

describe('failure path 4: the cap', () => {
  it('reports truncation rather than silently doing less than it planned', async () => {
    // One over the default cap of 2000. The point is that the shortfall is a number on the
    // run, not a thing someone has to infer from a count that looks low.
    mirrorHolds(Array.from({ length: 2001 }, (_, i) => todo(`c${i}`)));
    const res = await runBasecampTodoIngestion('cron');
    expect(res.truncated).toBe(true);
    expect(res.status).toBe('partial');
    expect(res.skipped.cap_reached).toBe(1);
    expect(linkEvidence).toHaveBeenCalledTimes(2000);
  });
});

describe('what the run tells the panel', () => {
  it('carries the undeclared containers it saw', async () => {
    mirrorHolds([
      todo('1'),
      todo('2', { todolistId: 'BIG', todolistName: 'Undeclared' }),
      todo('3', { todolistId: 'BIG', todolistName: 'Undeclared' }),
    ]);
    const res = await runBasecampTodoIngestion('manual');
    expect(res.unmatchedContainers).toEqual([
      expect.objectContaining({ id: 'BIG', todoCount: 2 }),
    ]);
  });

  it('reports considered and matched separately, so coverage is readable', async () => {
    mirrorHolds([todo('1'), todo('2', { todolistId: 'X' })]);
    const res = await runBasecampTodoIngestion('manual');
    expect(res.considered).toBe(2);
    expect(res.matched).toBe(1);
  });
});
