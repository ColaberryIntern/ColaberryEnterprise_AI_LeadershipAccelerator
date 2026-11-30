import type { Request, Response } from 'express';

jest.mock('../../services/revenueRoom/basecampTodoIngestion', () => ({
  SOURCE_SYSTEM: 'basecamp_todo',
  runBasecampTodoIngestion: jest.fn(),
}));
jest.mock('../../services/revenueRoom/revenueIngestionService', () => ({
  assignContainer: jest.fn(),
  getEffectiveMap: jest.fn(),
  getIngestionHealth: jest.fn(),
  getRecentRuns: jest.fn(),
  removeAssignment: jest.fn(),
}));

import {
  handleAssignContainer,
  handleGetEvidenceIngestion,
  handleRemoveAssignment,
  handleRunEvidenceIngestion,
} from '../revenueIngestionController';
import { runBasecampTodoIngestion } from '../../services/revenueRoom/basecampTodoIngestion';
import {
  assignContainer,
  getEffectiveMap,
  getIngestionHealth,
  getRecentRuns,
  removeAssignment,
} from '../../services/revenueRoom/revenueIngestionService';

/**
 * R5 - the ingestion API.
 *
 * The assertions that matter are about REFUSING a bad declaration at the point it is made.
 * `initiative_key` has no foreign key behind it, so a typo accepted here is stored, and then
 * rejected one link at a time by the next run - which reports `partial` with a message about
 * a link and no hint that the mapping is the broken thing.
 */
const res = () => {
  const r: any = { statusCode: 200, body: undefined };
  r.status = jest.fn((c: number) => { r.statusCode = c; return r; });
  r.json = jest.fn((b: unknown) => { r.body = b; return r; });
  return r as Response & { statusCode: number; body: any };
};

const req = (body: unknown = {}, admin: unknown = { email: 'ali@colaberry.com', role: 'super_admin' }) =>
  ({ body, admin } as unknown as Request);

const HEALTH = {
  state: 'ready',
  latest: {
    id: 'r1',
    trigger: 'cron',
    status: 'success',
    considered: 8368,
    matched: 256,
    createdLinks: 256,
    alreadyLinked: 0,
    blockedByUnlink: 0,
    rejected: 0,
    skipped: { trashed: 2, undeclared_container: 8110, unusable_row: 0 },
    unmatchedContainers: [{ kind: 'todolist', id: 'L9', label: 'Big list', todoCount: 77, latestAt: null }],
    errorClass: null,
    errorSummary: null,
    startedAt: '2026-11-29T18:00:00Z',
    completedAt: '2026-11-29T18:00:09Z',
  },
  zeroIsTrustworthy: true,
  note: null,
};

const VALID = {
  kind: 'todolist',
  id: '10015474303',
  label: 'Outreach Engine',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_paid_accelerator',
  relation: 'produced',
  confidence: 0.7,
  evidence: 'This list holds the outbound motion for the paid pilot pursuit.',
};

beforeEach(() => {
  jest.clearAllMocks();
  (getIngestionHealth as jest.Mock).mockResolvedValue(HEALTH);
  (getRecentRuns as jest.Mock).mockResolvedValue([HEALTH.latest]);
  (getEffectiveMap as jest.Mock).mockResolvedValue([]);
  (assignContainer as jest.Mock).mockResolvedValue(undefined);
  (removeAssignment as jest.Mock).mockResolvedValue(true);
  (runBasecampTodoIngestion as jest.Mock).mockResolvedValue({
    status: 'success', runId: 'r2', createdLinks: 3, rejected: 0,
  });
});

describe('reading the ingestion state', () => {
  it('returns health, runs, the map in force and the assignable initiatives', async () => {
    const r = res();
    await handleGetEvidenceIngestion(req(), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.data.health.zeroIsTrustworthy).toBe(true);
    expect(r.body.data.runs).toHaveLength(1);
    expect(Array.isArray(r.body.data.initiatives)).toBe(true);
  });

  /**
   * The proposals come off the latest run rather than being recounted, so the list and the
   * counts printed beside it came out of the same pass and cannot disagree.
   */
  it('takes the proposals from the latest run', async () => {
    const r = res();
    await handleGetEvidenceIngestion(req(), r);
    expect(r.body.data.proposals).toEqual(HEALTH.latest.unmatchedContainers);
  });

  it('offers an empty proposal list before any run, rather than inventing one', async () => {
    (getIngestionHealth as jest.Mock).mockResolvedValue({ ...HEALTH, latest: null });
    const r = res();
    await handleGetEvidenceIngestion(req(), r);
    expect(r.body.data.proposals).toEqual([]);
  });

  it('offers only initiatives whose keys can be enumerated', async () => {
    const r = res();
    await handleGetEvidenceIngestion(req(), r);
    const keys: string[] = r.body.data.initiatives.map((i: any) => i.key);
    expect(keys).toContain('membership_subscriptions');
    // The government card's keys are delivery_project_id UUIDs that exist only in the
    // database, so there is no list to offer and offering the card itself would produce an
    // initiative_key the spine rejects.
    expect(keys).not.toContain('gov_bid_pursuit');
    expect(r.body.data.initiatives.every((i: any) => i.type !== 'gov_bid')).toBe(true);
  });

  it('says it could not read rather than returning an empty state', async () => {
    (getIngestionHealth as jest.Mock).mockRejectedValue(new Error('db down'));
    const r = res();
    await handleGetEvidenceIngestion(req(), r);
    expect(r.statusCode).toBe(500);
    expect(r.body.error).toBe('EvidenceIngestionUnavailable');
  });
});

describe('running the ingestion', () => {
  it('runs it and returns what it did', async () => {
    const r = res();
    await handleRunEvidenceIngestion(req(), r);
    expect(runBasecampTodoIngestion).toHaveBeenCalledWith('manual');
    expect(r.body.data.createdLinks).toBe(3);
  });

  /**
   * A failed RUN is a successful REQUEST whose answer is bad news. A 500 here would be the
   * caller's error channel reporting someone else's failure, and the client would show a
   * generic "request failed" instead of the error class the run actually recorded.
   */
  it('answers 200 for a failed run, with the failure in the body', async () => {
    (runBasecampTodoIngestion as jest.Mock).mockResolvedValue({
      status: 'failed', errorClass: 'UpstreamUnavailable', createdLinks: 0,
    });
    const r = res();
    await handleRunEvidenceIngestion(req(), r);
    expect(r.statusCode).toBe(200);
    expect(r.body.data.status).toBe('failed');
    expect(r.body.data.errorClass).toBe('UpstreamUnavailable');
  });

  it('500s if the ingestion throws, which it is documented not to do', async () => {
    (runBasecampTodoIngestion as jest.Mock).mockRejectedValue(new Error('boom'));
    const r = res();
    await handleRunEvidenceIngestion(req(), r);
    expect(r.statusCode).toBe(500);
    expect(r.body.error).toBe('EvidenceIngestionCrashed');
  });
});

describe('declaring a container', () => {
  it('stores a valid declaration and records who made it', async () => {
    const r = res();
    await handleAssignContainer(req(VALID), r);
    expect(r.statusCode).toBe(200);
    expect(assignContainer).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10015474303' }), 'ali@colaberry.com',
    );
  });

  /** The assertion this controller exists for. */
  it('refuses an initiative key the spine would reject, before storing it', async () => {
    const r = res();
    await handleAssignContainer(req({ ...VALID, initiativeKey: 'hypothesis_typo' }), r);
    expect(r.statusCode).toBe(400);
    expect(r.body.error).toBe('InvalidAssignment');
    // The message names the real problem rather than "invalid input".
    expect(r.body.message).toContain('not a known');
    expect(assignContainer).not.toHaveBeenCalled();
  });

  it('refuses a gov_bid key that is not a delivery project UUID', async () => {
    const r = res();
    await handleAssignContainer(
      req({ ...VALID, initiativeType: 'gov_bid', initiativeKey: 'detroit' }), r,
    );
    expect(r.statusCode).toBe(400);
    expect(assignContainer).not.toHaveBeenCalled();
  });

  it('refuses an initiative type outside the spine vocabulary', async () => {
    const r = res();
    await handleAssignContainer(req({ ...VALID, initiativeType: 'vibes' }), r);
    expect(r.statusCode).toBe(400);
    expect(assignContainer).not.toHaveBeenCalled();
  });

  it('refuses a relation outside the vocabulary', async () => {
    const r = res();
    await handleAssignContainer(req({ ...VALID, relation: 'vibed_with' }), r);
    expect(r.statusCode).toBe(400);
  });

  it('refuses a confidence outside 0 to 1', async () => {
    for (const confidence of [-0.1, 1.5, 70]) {
      const r = res();
      await handleAssignContainer(req({ ...VALID, confidence }), r);
      expect(r.statusCode).toBe(400);
    }
    expect(assignContainer).not.toHaveBeenCalled();
  });

  /**
   * A declaration with no reason is indistinguishable from a guess six months later, and this
   * is the field a reader will want to argue with.
   */
  it('refuses a declaration with no evidence sentence', async () => {
    for (const evidence of ['', 'because']) {
      const r = res();
      await handleAssignContainer(req({ ...VALID, evidence }), r);
      expect(r.statusCode).toBe(400);
    }
    expect(assignContainer).not.toHaveBeenCalled();
  });

  it('refuses a container id that is not digits, which would match nothing', async () => {
    for (const id of ['', ' 10015474303', 'L1', '1004_7']) {
      const r = res();
      await handleAssignContainer(req({ ...VALID, id }), r);
      expect(r.statusCode).toBe(400);
    }
  });

  it('refuses a container kind outside todolist and project', async () => {
    const r = res();
    await handleAssignContainer(req({ ...VALID, kind: 'bucket' }), r);
    expect(r.statusCode).toBe(400);
  });

  it('500s when the store fails, rather than reporting a declaration that was not saved', async () => {
    (assignContainer as jest.Mock).mockRejectedValue(new Error('db down'));
    const r = res();
    await handleAssignContainer(req(VALID), r);
    expect(r.statusCode).toBe(500);
  });
});

describe('withdrawing a declaration', () => {
  it('removes it and says the existing links were left alone', async () => {
    const r = res();
    await handleRemoveAssignment(req({ kind: 'todolist', id: '123' }), r);
    expect(r.statusCode).toBe(200);
    // Silently emptying a timeline as a side effect of editing a dropdown is how people learn
    // not to touch the dropdown, so the response says what did NOT happen.
    expect(r.body.data.note).toContain('left in place');
  });

  it('404s a container with no stored declaration', async () => {
    (removeAssignment as jest.Mock).mockResolvedValue(false);
    const r = res();
    await handleRemoveAssignment(req({ kind: 'todolist', id: '123' }), r);
    expect(r.statusCode).toBe(404);
    expect(r.body.message).toContain('seeded one cannot be deleted');
  });

  it('400s a malformed request', async () => {
    const r = res();
    await handleRemoveAssignment(req({ kind: 'todolist' }), r);
    expect(r.statusCode).toBe(400);
    expect(removeAssignment).not.toHaveBeenCalled();
  });
});
