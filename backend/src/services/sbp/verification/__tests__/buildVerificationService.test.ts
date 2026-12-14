/**
 * The loop, end to end, with GitHub and Postgres mocked.
 *
 * The property under test that is worth the most: READING THE SAME COMMIT TWICE
 * AWARDS ONCE. Everything else in this file exists to prove the loop does not
 * reach that award by the wrong route — a rate limit must not read as "nothing
 * done", a mangled file must not silently un-verify anything, and a story with
 * no commit must not be stamped.
 */
const mockProjectFindByPk = jest.fn();
const mockTaskFindOne = jest.fn();
const mockTaskUpdate = jest.fn();
const mockConnectionFindOne = jest.fn();
const mockGetPublishedPlan = jest.fn();
const mockMarkVerified = jest.fn();
const mockRecordEvidence = jest.fn();
const mockGetBudgetPerUnitXp = jest.fn();
const mockRecompute = jest.fn();
const mockEvaluatePromotion = jest.fn();
/* StudentTask.findAll. Empty by default (no gov proposal rows, nothing latched for A3); the
 * proposal-story suite routes it on the requested columns. */
const mockTaskFindAll = jest.fn();

jest.mock('../../../../models/Project', () => ({
  __esModule: true,
  default: { findByPk: (...a: any[]) => mockProjectFindByPk(...a) },
}));
jest.mock('../../../../models/StudentTask', () => ({
  __esModule: true,
  default: {
    findOne: (...a: any[]) => mockTaskFindOne(...a),
    update: (...a: any[]) => mockTaskUpdate(...a),
    /* A3 reads the already-latched story ids once, before the story loop, so the
     * completion gate can never revoke a completion. Empty here: these suites are
     * about the loop itself, and A3 is off unless its flag is set. */
    findAll: (...a: any[]) => mockTaskFindAll(...a),
    /* The STORY-900 and STORY-950 board lookups. Zero, which is the production
     * state. Present rather than omitted so those resolvers answer rather than
     * throwing into their fail-soft path and filling the output with warnings
     * that have nothing to do with what these suites assert. */
    count: async () => 0,
  },
}));
jest.mock('../../../../models/GitHubConnection', () => ({
  __esModule: true,
  default: { findOne: (...a: any[]) => mockConnectionFindOne(...a) },
}));
jest.mock('../../planStore', () => ({
  getPublishedPlan: (...a: any[]) => mockGetPublishedPlan(...a),
}));
jest.mock('../../../projects/projectWriteService', () => ({
  markTaskVerifiedComplete: (...a: any[]) => mockMarkVerified(...a),
}));
jest.mock('../../../progression/evidenceEngine', () => ({
  recordEvidence: (...a: any[]) => mockRecordEvidence(...a),
}));
jest.mock('../../../progression/pointsConfigService', () => ({
  getBudgetPerUnitXp: (...a: any[]) => mockGetBudgetPerUnitXp(...a),
}));
jest.mock('../../../progression/competencyEngine', () => ({
  recomputeForEnrollment: (...a: any[]) => mockRecompute(...a),
}));
jest.mock('../../../progression/promotionService', () => ({
  evaluateForEnrollment: (...a: any[]) => mockEvaluatePromotion(...a),
}));
// The HUD ledger (student_points_events) — the topbar total and every "+N pts"
// badge. A verified story pays it beside Builder XP as of 2026-09-11.
const mockAwardPoints = jest.fn();
jest.mock('../../../pointsService', () => ({
  award: (...a: any[]) => mockAwardPoints(...a),
}));
jest.mock('../../../../config/env', () => ({
  env: { ...jest.requireActual('../../../../config/env').env, portalPointsAwardEnabled: true },
}));

import { verifyBuildFromRepo, STORY_XP_KEY, VERIFIER_SOURCE } from '../buildVerificationService';
import { PROGRESS_SCHEMA_VERSION } from '../progressContract';
import { COMMAND_CENTER_ACCEPTANCE } from '../../commandCenterStory';
import { threeSurfaceAcceptance } from '../../threeSurfaceStory';

const PROJECT_ID = '11111111-1111-1111-1111-111111111111';
const ENROLLMENT_ID = '22222222-2222-2222-2222-222222222222';
const SHA = 'f'.repeat(40);
const CRIT_A = 'The roster endpoint returns 200';
const CRIT_B = 'An unauthenticated caller gets 401';

const PLAN = {
  version: 3,
  plan: {
    stories: [
      { id: 'STORY-001', acceptance: [CRIT_A, CRIT_B] },
      { id: 'STORY-002', acceptance: ['something else'] },
    ],
  },
};

function progressJson(passedB = true): string {
  return JSON.stringify({
    schema_version: PROGRESS_SCHEMA_VERSION,
    stories: [{
      id: 'STORY-001',
      criteria: [{ text: CRIT_A, passed: true }, { text: CRIT_B, passed: passedB }],
    }],
  });
}

/**
 * A fetch stand-in over a tiny in-memory GitHub. Routed on the path so the test
 * exercises the real reader — its retries, its base64 decode, its detail fetch
 * for the changed-file count — rather than a stub of it.
 */
function githubFetch(opts: { progress?: string | null; commitMessage?: string; changedFiles?: number; status?: number } = {}) {
  const {
    progress = progressJson(),
    commitMessage = 'STORY-001: roster endpoint\n\nStory: STORY-001',
    changedFiles = 2,
    status,
  } = opts;

  return jest.fn(async (url: string) => {
    const path = String(url);
    const json = (body: unknown, s = 200): any => ({
      ok: s >= 200 && s < 300,
      status: s,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: { get: () => null },
    });
    if (status) return json({ message: 'boom' }, status);

    if (path.includes('/contents/')) {
      return progress === null
        ? json({ message: 'Not Found' }, 404)
        : json({ content: Buffer.from(progress, 'utf8').toString('base64') });
    }
    if (/\/commits\/[0-9a-f]{40}/.test(path)) {
      return json({
        sha: SHA,
        commit: { message: commitMessage, author: { name: 'Student', date: '2026-08-10T12:00:00Z' } },
        files: new Array(changedFiles).fill({ filename: 'src/roster.ts' }),
      });
    }
    if (path.includes('/commits?')) {
      return json([{ sha: SHA, commit: { message: commitMessage, author: { date: '2026-08-10T12:00:00Z' } } }]);
    }
    return json({ message: 'Not Found' }, 404);
  }) as unknown as typeof fetch;
}

/** A task row whose verified_at reflects whatever previous runs did to it. */
function taskRow(storyId: string, verifiedAt: Date | null = null) {
  return { id: `task-${storyId}`, story_id: storyId, verified_at: verifiedAt };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.GITHUB_TOKEN = 'test-token';
  mockProjectFindByPk.mockResolvedValue({ id: PROJECT_ID, enrollment_id: ENROLLMENT_ID });
  mockConnectionFindOne.mockResolvedValue({ repo_owner: 'ColaberryIntern', repo_name: 'roster-abc12345' });
  mockGetPublishedPlan.mockResolvedValue(PLAN);
  mockTaskFindOne.mockImplementation(async ({ where }: any) => taskRow(where.story_id));
  mockTaskUpdate.mockResolvedValue([1]);
  mockTaskFindAll.mockResolvedValue([]);
  mockMarkVerified.mockResolvedValue({ id: 'x', story_id: 'STORY-001', status: 'complete', verified_at: new Date() });
  mockRecordEvidence.mockResolvedValue({ builder_xp: 0, created: true });
  mockAwardPoints.mockResolvedValue({ awarded: true, points: 400 });
  // The 2-story PLAN against an 800 budget: 400 a story.
  mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 400, budget: 800, reason: null });
  mockRecompute.mockResolvedValue([]);
  mockEvaluatePromotion.mockResolvedValue({
    promoted: false, level: 'builder', rank: 0, readiness: 0,
    verdict: { eligible: false, gaps: [] },
  });
});

describe('verifyBuildFromRepo — the happy path', () => {
  it('verifies exactly the claimed story, stamps it, and records evidence against the sha', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });

    expect(summary.ok).toBe(true);
    expect(summary.plan_version).toBe(3);
    expect(summary.rollup.stories_verified).toBe(1);
    expect(summary.rollup.newly_verified).toEqual(['STORY-001']);
    // STORY-002 was never claimed and has no commit.
    expect(summary.stories.find((s) => s.story_id === 'STORY-002')?.state).toBe('not_started');

    expect(mockMarkVerified).toHaveBeenCalledTimes(1);
    expect(mockMarkVerified).toHaveBeenCalledWith(PROJECT_ID, 'STORY-001', expect.objectContaining({
      source: VERIFIER_SOURCE, ref: SHA,
    }));
    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({
      enrollmentId: ENROLLMENT_ID,
      source: 'github_commit',
      sourceRef: `STORY-001@${SHA}`,
      typeSlug: STORY_XP_KEY,
    }));
  });

  it('writes a verdict for EVERY story, not only the verified one', async () => {
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    const written = mockTaskUpdate.mock.calls.map((c) => c[0].verification_json);
    // 3, not 2: the plan's two stories PLUS STORY-000, which is judged on the
    // Command Center's own acceptance constant because the plan never lists it.
    expect(written).toHaveLength(3);
    // STORY-000 and STORY-002 are untouched by this fixture; STORY-001 verifies.
    expect(written.map((w: any) => w.state).sort()).toEqual(['not_started', 'not_started', 'verified']);
  });
});

describe('idempotency — reading the same commit twice awards once', () => {
  it('does not record evidence again once the task is already verified', async () => {
    const fetchImpl = githubFetch();

    const first = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });
    expect(first.rollup.newly_verified).toEqual(['STORY-001']);
    expect(mockRecordEvidence).toHaveBeenCalledTimes(1);

    // Second run: the row now carries verified_at, exactly as the first run left it.
    mockTaskFindOne.mockImplementation(async ({ where }: any) =>
      taskRow(where.story_id, where.story_id === 'STORY-001' ? new Date('2026-08-10T12:05:00Z') : null));

    const second = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });
    expect(second.rollup.stories_verified).toBe(1);      // still verified
    expect(second.rollup.newly_verified).toEqual([]);    // but nothing new
    expect(second.rollup.xp_awarded).toBe(0);
    expect(mockRecordEvidence).toHaveBeenCalledTimes(1); // ← the whole point
  });

  it('even if the transition guard were bypassed, the evidence key is the backstop', async () => {
    // recordEvidence reports created:false when its idempotency key already exists.
    mockRecordEvidence.mockResolvedValue({ builder_xp: 40, created: false });
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(summary.rollup.xp_awarded).toBe(0);
    expect(summary.rollup.newly_verified).toEqual([]);
  });
});

/**
 * The HUD ledger. Builder XP lives in xp_events; the topbar total and every
 * "+N pts" badge read student_points_events. Until 2026-09-11 a verified story
 * moved only the first — project work showed no points anywhere a student
 * looks. Ali: "points should be on the Today timeline for the project work."
 */
describe('a verified story pays the HUD ledger at the same rate, once', () => {
  it('awards the per-story rate under the Today feed ref of the task', async () => {
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });

    expect(mockAwardPoints).toHaveBeenCalledTimes(1);
    expect(mockAwardPoints).toHaveBeenCalledWith(ENROLLMENT_ID, expect.objectContaining({
      eventType: STORY_XP_KEY,
      eventKey: 'project:task-STORY-001',      // `project:<task id>` — what the feed calls this item
      points: 400,                              // the SAME figure recordEvidence was handed
      metadata: expect.objectContaining({ project_id: PROJECT_ID, story_id: 'STORY-001', commit_sha: SHA }),
    }));
  });

  it('does not pay again when the story was already verified on a previous run', async () => {
    const fetchImpl = githubFetch();
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });
    mockTaskFindOne.mockImplementation(async ({ where }: any) =>
      taskRow(where.story_id, where.story_id === 'STORY-001' ? new Date('2026-08-10T12:05:00Z') : null));

    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });

    expect(mockAwardPoints).toHaveBeenCalledTimes(1);
  });

  it('pays nothing to the HUD when the budget is unset — the same fail-closed rule as Builder XP', async () => {
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 0, budget: null, reason: 'no_budget_set' });
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(mockAwardPoints).not.toHaveBeenCalled();
  });

  it('is a MIRROR of the evidence, not a gate on it: a failed HUD award does not fail the sync', async () => {
    mockAwardPoints.mockRejectedValue(new Error('connection terminated'));
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(summary.ok).toBe(true);
    expect(summary.rollup.newly_verified).toEqual(['STORY-001']);   // the verification itself landed
    expect(mockRecordEvidence).toHaveBeenCalledTimes(1);            // and Builder XP was recorded first
  });

  it('never pays a story the repo did not verify', async () => {
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 400, budget: 800, reason: null });
    // Only STORY-001 is claimed with a commit in the fixture; STORY-002 and STORY-000 are not.
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    const keys = mockAwardPoints.mock.calls.map((c) => c[1].eventKey);
    expect(keys).toEqual(['project:task-STORY-001']);
  });
});

describe('the award is a share of the capstone budget, not a per-story rate', () => {
  it('divides by the PUBLISHED PLAN story count, not by what the student finished', async () => {
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    // The plan has 2 stories and only STORY-001 verified, so the divisor is not
    // "what they finished". It is 3 rather than 2 because STORY-000 is a story
    // the student genuinely builds and is now verifiable — which is what the
    // seeded config always said should happen ("STORY-000 counts as an ordinary
    // story and takes an equal share") and what the divisor previously did not.
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 3);
  });

  it('resolves the rate ONCE per run, not once per story', async () => {
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledTimes(1);
  });

  it('hands the divided figure to the award, so every story on a run pays the same', async () => {
    mockRecordEvidence.mockResolvedValue({ builder_xp: 400, created: true });
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({
      typeSlug: STORY_XP_KEY,
      builderXpOverride: 400,
    }));
    expect(summary.rollup.xp_awarded).toBe(400);
  });

  it('a bigger plan pays less per story for the same budget', async () => {
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 27, budget: 800, reason: null });
    mockRecordEvidence.mockResolvedValue({ builder_xp: 27, created: true });
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(summary.rollup.xp_awarded).toBe(27);
  });

  it('still records the evidence trail when the budget is unset, awarding nothing', async () => {
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 0, budget: null, reason: 'no_budget_set' });
    mockRecordEvidence.mockResolvedValue({ builder_xp: 0, created: true });
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });

    expect(summary.ok).toBe(true);
    expect(summary.rollup.newly_verified).toEqual(['STORY-001']);   // the story still counts
    expect(summary.rollup.xp_awarded).toBe(0);                      // but no XP moves
    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({ builderXpOverride: 0 }));
  });
});

describe('the two halves fail independently', () => {
  it('a story with no commit is NOT verified and is never stamped', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ commitMessage: 'wip: poking at things' }),
    });
    expect(summary.stories.find((s) => s.story_id === 'STORY-001')?.state).toBe('submitted');
    expect(mockMarkVerified).not.toHaveBeenCalled();
    expect(mockRecordEvidence).not.toHaveBeenCalled();
  });

  it('a commit that changed no files is not evidence', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch({ changedFiles: 0 }) });
    expect(summary.stories.find((s) => s.story_id === 'STORY-001')?.state).toBe('submitted');
    expect(mockMarkVerified).not.toHaveBeenCalled();
  });

  it('3 of 4 criteria reports as submitted with the outstanding one named', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: progressJson(false) }),
    });
    const s = summary.stories.find((x) => x.story_id === 'STORY-001')!;
    expect(s.state).toBe('submitted');
    expect(s.criteria_passed).toBe(1);
    expect(s.criteria_total).toBe(2);
    expect(s.outstanding).toEqual([CRIT_B]);
    expect(mockMarkVerified).not.toHaveBeenCalled();
  });
});

describe('failure paths never look like "nothing done"', () => {
  /**
   * This used to assert `mockTaskUpdate` was never called, on the theory that
   * writing nothing was the conservative choice. It is not: the row keeps the
   * last READABLE verdict and the portal renders it as this push's answer, so
   * "writes nothing" means "leaves something false on the student's screen".
   * See progressReadError.test.ts for the production case that proved it.
   *
   * What must stay untouched is the RECORD — verified_at and the award — never
   * the message. So the assertion is now narrower and stronger: the only field
   * this path may write is `verification_json`.
   */
  it('a malformed progress file is rejected loudly, telling the student why and awarding nothing', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: '{ "schema_version": 1, "stories": [ }' }),
    });
    expect(summary.ok).toBe(false);
    expect(summary.error_class).toBe('ProgressFileNotJson');
    expect(summary.reason).toMatch(/not valid JSON/);

    for (const call of mockTaskUpdate.mock.calls) {
      expect(Object.keys(call[0])).toEqual(['verification_json']);
      expect(call[0].verification_json.read_error).toMatch(/not valid JSON/);
      expect(call[0].verification_json.read_error_class).toBe('ProgressFileNotJson');
    }
    expect(mockMarkVerified).not.toHaveBeenCalled();
    expect(mockRecordEvidence).not.toHaveBeenCalled();
  });

  it('a missing progress file is a normal state, not a rejection', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch({ progress: null }) });
    expect(summary.ok).toBe(true);
    expect(summary.rollup.stories_verified).toBe(0);
  });

  it('a GitHub rate limit is reported as a rate limit, not as zero progress', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch({ status: 429 }) });
    expect(summary.ok).toBe(false);
    expect(summary.error_class).toBe('RateLimited');
    expect(summary.reason).toMatch(/rate-limiting/);
    expect(mockTaskUpdate).not.toHaveBeenCalled();
  });

  it('no published plan is a clear state, not a crash', async () => {
    mockGetPublishedPlan.mockResolvedValue(null);
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(summary.ok).toBe(false);
    expect(summary.error_class).toBe('NoPublishedPlan');
  });

  it('no workspace repo is a clear state, not a crash', async () => {
    mockConnectionFindOne.mockResolvedValue(null);
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(summary.ok).toBe(false);
    expect(summary.error_class).toBe('NoWorkspaceRepo');
  });
});

/**
 * STORY-000 — the Command Center — is scaffolding the platform authors, so it is
 * deliberately absent from `plan.stories`. This loop used to build its spec list
 * from `plan.stories` alone, which meant STORY-000 got no verdict, no
 * `verification_json` and no route to `verified_at`.
 *
 * That was invisible while completion was a client-side checkbox. The moment the
 * button was gated on the latch it became the one story on every build that
 * could never be finished — including the very first thing every student builds.
 */
describe('STORY-000 is verifiable even though the plan does not list it', () => {
  const CC_CRIT = [...COMMAND_CENTER_ACCEPTANCE];

  const ccProgress = () => JSON.stringify({
    schema_version: PROGRESS_SCHEMA_VERSION,
    stories: [{ id: 'STORY-000', criteria: CC_CRIT.map((text) => ({ text, passed: true })) }],
  });

  it('verifies the Command Center from its own acceptance constant', async () => {
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({
        progress: ccProgress(),
        commitMessage: 'STORY-000: build the Command Center',
      }),
    });

    const cc = summary.stories.find((s) => s.story_id === 'STORY-000');
    expect(cc).toBeDefined();
    expect(cc!.state).toBe('verified');
    expect(cc!.criteria_total).toBe(CC_CRIT.length);
    expect(cc!.outstanding).toEqual([]);
    expect(mockMarkVerified).toHaveBeenCalledWith(
      PROJECT_ID, 'STORY-000', expect.objectContaining({ ref: SHA }),
    );
  });

  it('reports what is outstanding when the criteria are only partly ticked', async () => {
    const partial = JSON.stringify({
      schema_version: PROGRESS_SCHEMA_VERSION,
      stories: [{
        id: 'STORY-000',
        criteria: [{ text: CC_CRIT[0], passed: true }, { text: CC_CRIT[1], passed: false }],
      }],
    });
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: partial, commitMessage: 'STORY-000: partial' }),
    });

    const cc = summary.stories.find((s) => s.story_id === 'STORY-000')!;
    expect(cc.state).toBe('submitted');
    // The exact remaining lines, so the workspace can name them. Asserted as an
    // equality against the constant rather than by index: only the first
    // criterion was ticked, so every other one — however many the plan grows to
    // carry — must come back outstanding, in plan order.
    expect(cc.outstanding).toEqual(CC_CRIT.slice(1));
  });

  it('does not double-count when a plan already carries its own STORY-000', async () => {
    // The plan is the authority on every story it actually contains.
    mockGetPublishedPlan.mockResolvedValue({
      version: 3,
      plan_sha256: 'abc',
      plan: { stories: [{ id: 'STORY-000', acceptance: ['a plan-authored criterion'] }] },
    });
    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch({ progress: null }) });

    expect(summary.stories.filter((s) => s.story_id === 'STORY-000')).toHaveLength(1);
    expect(summary.stories[0].criteria_total).toBe(1);
  });
});

describe('shipping moves your rank', () => {
  /**
   * Until this landed, evaluateForEnrollment was reachable ONLY from the
   * curriculum-card path. A student could verify every story in their build and
   * stay at rank 0 indefinitely, and ten people were found doing exactly that.
   */
  it('evaluates promotion when a story is newly verified', async () => {
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
    expect(mockRecompute).toHaveBeenCalledWith(ENROLLMENT_ID);
    expect(mockEvaluatePromotion).toHaveBeenCalledWith(ENROLLMENT_ID);
  });

  it('does NOT evaluate on a re-sync that confirms nothing new', async () => {
    // The workspace syncs on arrival. Evaluating unconditionally would put two
    // writes behind every page load.
    const fetchImpl = githubFetch();
    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });
    expect(mockEvaluatePromotion).toHaveBeenCalledTimes(1);

    mockTaskFindOne.mockImplementation(async ({ where }: any) =>
      taskRow(where.story_id, where.story_id === 'STORY-001' ? new Date('2026-08-10T12:05:00Z') : null));

    const second = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl });
    expect(second.rollup.newly_verified).toEqual([]);
    expect(mockEvaluatePromotion).toHaveBeenCalledTimes(1); // still 1
  });

  it('a promotion that throws does not fail the verification', async () => {
    // Reading the repo is what the caller asked for. Losing a student their
    // confirmed stories because the promotion step threw would be a far worse
    // bug than a late promotion, and the next sync re-evaluates them anyway.
    mockEvaluatePromotion.mockRejectedValue(new Error('promotion blew up'));

    const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });

    expect(summary.ok).toBe(true);
    expect(summary.rollup.stories_verified).toBe(1);
    expect(summary.rollup.newly_verified).toEqual(['STORY-001']);
    expect(mockMarkVerified).toHaveBeenCalledTimes(1);
  });
});

/**
 * THE AWARD ARITHMETIC, ON THE PAY SIDE.
 *
 * These cases exist because two mutations survived without them. Reverting this file's
 * denominator to `specs.length`, and reverting its payout to the flat `storyAward.per_unit`,
 * both left every suite green: the `storyPoints` suite proves the SHOW side and nothing here
 * proved the side that moves XP. A fix nothing can fail is not a fix.
 *
 * STORY-000 under the three-surface shape is one row carrying three surfaces' work. The budget
 * must be divided by the units and the row must be paid its units, or folding three rows into
 * one is a pay cut dressed as a refactor: measured at an 800-point budget and a 14-story median
 * plan, 53 where the three rows paid 141.
 */
describe('verifyBuildFromRepo — the budget is split across UNITS, not rows', () => {
  const COMPOSED = threeSurfaceAcceptance();

  /** A progress.json claiming STORY-000, against whichever criteria list the board shows. */
  const claim = (criteria: readonly string[]): string => JSON.stringify({
    schema_version: PROGRESS_SCHEMA_VERSION,
    stories: [{ id: 'STORY-000', criteria: criteria.map((text) => ({ text, passed: true })) }],
  });

  const story000Commit = 'STORY-000: all three surfaces\n\nStory: STORY-000';

  /**
   * Put the board in one shape or the other.
   *
   * The SHAPE lives in the row's criteria column, which is the whole point of resolving it from
   * the project rather than from the env flag — so these cases set a row, not a setting.
   */
  const board = (shape: 'three-surface' | 'old') => {
    mockTaskFindOne.mockImplementation(async ({ where }: any) => (
      where.story_id === 'STORY-000' && shape === 'three-surface'
        ? { ...taskRow('STORY-000'), acceptance: COMPOSED }
        : taskRow(where.story_id)
    ));
  };

  it('divides by units: two plan stories plus a three-surface STORY-000 is FIVE, not three', async () => {
    board('three-surface');
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: claim(COMPOSED), commitMessage: story000Commit }),
    });

    expect(summary.ok).toBe(true);
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 5);
  });

  it('pays the three-surface story its THREE units, on both ledgers', async () => {
    board('three-surface');
    // 800 across five units.
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 160, budget: 800, reason: null });

    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: claim(COMPOSED), commitMessage: story000Commit }),
    });

    expect(summary.rollup.newly_verified).toEqual(['STORY-000']);
    // Builder XP (xp_events) ...
    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({
      sourceRef: `STORY-000@${SHA}`,
      builderXpOverride: 480,
    }));
    // ... and the HUD ledger (student_points_events), at the SAME number. The two moving in
    // step is the rule this file's companion exists to keep.
    expect(mockAwardPoints).toHaveBeenCalledWith(ENROLLMENT_ID, expect.objectContaining({
      points: 480,
    }));
  });

  it('grades the NINETEEN criteria the board shows, not the five the old constant holds', async () => {
    // The sharper half of the defect. With the shape unresolved, this function graded STORY-000
    // against COMMAND_CENTER_ACCEPTANCE while the student's checklist listed all three surfaces:
    // building the Command Center alone would have verified the story and completed the build
    // with neither demo written.
    board('three-surface');
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: claim(COMPOSED), commitMessage: story000Commit }),
    });

    const story = summary.stories.find((s) => s.story_id === 'STORY-000')!;
    expect(story.criteria_total).toBe(COMPOSED.length);
    expect(COMPOSED.length).toBeGreaterThan(COMMAND_CENTER_ACCEPTANCE.length);
    expect(story.state).toBe('verified');
  });

  it('refuses the story when only the Command Center surface is claimed', async () => {
    // The same assertion from the other direction, which is the one that would have caught the
    // defect: claiming the old five against a three-surface board must NOT verify.
    board('three-surface');
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: claim(COMMAND_CENTER_ACCEPTANCE), commitMessage: story000Commit }),
    });

    const story = summary.stories.find((s) => s.story_id === 'STORY-000')!;
    expect(story.state).not.toBe('verified');
    expect(summary.rollup.newly_verified).toEqual([]);
    expect(mockRecordEvidence).not.toHaveBeenCalled();
  });

  it('leaves the old shape paying exactly what it pays today', async () => {
    // The control. A suite that only asserted the new shape would pass with units hardcoded to
    // three for every story, which would overpay every build on the platform.
    board('old');
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 266, budget: 800, reason: null });

    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: claim(COMMAND_CENTER_ACCEPTANCE), commitMessage: story000Commit }),
    });

    expect(summary.rollup.newly_verified).toEqual(['STORY-000']);
    // Two plan stories plus one one-unit STORY-000.
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 3);
    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({ builderXpOverride: 266 }));
    expect(mockAwardPoints).toHaveBeenCalledWith(ENROLLMENT_ID, expect.objectContaining({ points: 266 }));
  });

  it('pays an ORDINARY plan story one unit even on a three-surface build', async () => {
    // The units belong to the story that carries three surfaces, not to the build.
    board('three-surface');
    mockGetBudgetPerUnitXp.mockResolvedValue({ per_unit: 160, budget: 800, reason: null });

    await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });

    expect(mockRecordEvidence).toHaveBeenCalledWith(expect.objectContaining({
      sourceRef: `STORY-001@${SHA}`,
      builderXpOverride: 160,
    }));
  });
});

/**
 * The P1-P7 proposal ladder on a gov board.
 *
 * The materializer writes these rows and the verifier never had a spec for them, so a P story could
 * be committed and ticked and still read `not_started` forever (TxDOT DebtBook, 11 Dec 2026). They
 * are now judged, and they pay nothing: they sit outside the pay list the budget is divided by.
 */
describe('gov proposal stories are judged from the board, and paid nothing', () => {
  const P1_CRIT = ['P1 criterion one', 'P1 criterion two'];
  const P8_CRIT = ['Ali marked it submitted'];

  /** A board carrying P1 and P8 rows, answered only for the proposal lookup (which asks for acceptance). */
  function proposalBoard(opts: { throws?: boolean } = {}) {
    mockTaskFindAll.mockImplementation(async (q: any) => {
      if (!(q?.attributes ?? []).includes('acceptance')) return [];
      if (opts.throws) throw new Error('db blip');
      return [
        { story_id: 'STORY-P8', acceptance: P8_CRIT },
        { story_id: 'STORY-P1', acceptance: P1_CRIT },
      ];
    });
  }

  const proposalProgress = () => JSON.stringify({
    schema_version: PROGRESS_SCHEMA_VERSION,
    stories: [
      { id: 'STORY-P1', criteria: P1_CRIT.map((text) => ({ text, passed: true })) },
      { id: 'STORY-P8', criteria: P8_CRIT.map((text) => ({ text, passed: true })) },
    ],
  });
  const proposalCommit = 'Proposal: orient and submit\n\nStory: STORY-P1\nStory: STORY-P8';

  it('verifies a committed, fully ticked P1 and completes its task', async () => {
    proposalBoard();
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: proposalProgress(), commitMessage: proposalCommit }),
    });

    expect(summary.stories.find((s) => s.story_id === 'STORY-P1')?.state).toBe('verified');
    expect(mockMarkVerified).toHaveBeenCalledWith(PROJECT_ID, 'STORY-P1', expect.objectContaining({ ref: SHA }));
  });

  it('pays nothing for it, on either ledger', async () => {
    proposalBoard();
    await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: proposalProgress(), commitMessage: proposalCommit }),
    });

    const refs = mockRecordEvidence.mock.calls.map((c) => c[0].sourceRef);
    expect(refs.some((r: string) => r.startsWith('STORY-P'))).toBe(false);
    const awarded = mockAwardPoints.mock.calls.map((c) => c[1].metadata?.story_id);
    expect(awarded.some((id: string) => String(id).startsWith('STORY-P'))).toBe(false);
  });

  it('leaves the build rate exactly where it was: the divisor is still the plan plus STORY-000', async () => {
    proposalBoard();
    await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: proposalProgress(), commitMessage: proposalCommit }),
    });
    expect(mockGetBudgetPerUnitXp).toHaveBeenCalledWith(STORY_XP_KEY, 3);
  });

  it('never judges P8 from the repo, even committed and fully ticked: marking submitted is Ali\'s', async () => {
    proposalBoard();
    const summary = await verifyBuildFromRepo(PROJECT_ID, {
      fetchImpl: githubFetch({ progress: proposalProgress(), commitMessage: proposalCommit }),
    });

    expect(summary.stories.find((s) => s.story_id === 'STORY-P8')).toBeUndefined();
    expect(mockMarkVerified).not.toHaveBeenCalledWith(PROJECT_ID, 'STORY-P8', expect.anything());
  });

  it('a failed proposal lookup judges no P story and still verifies the build stories', async () => {
    proposalBoard({ throws: true });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const summary = await verifyBuildFromRepo(PROJECT_ID, { fetchImpl: githubFetch() });
      expect(summary.ok).toBe(true);
      expect(summary.rollup.newly_verified).toEqual(['STORY-001']);
      expect(summary.stories.some((s) => s.story_id.startsWith('STORY-P'))).toBe(false);
      expect(warn.mock.calls.some((c) => String(c[0]).includes('proposal_story_specs_lookup_failed'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});
