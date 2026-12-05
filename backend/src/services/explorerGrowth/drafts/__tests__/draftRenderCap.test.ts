/**
 * The generation cap on the nightly Explorer draft render.
 *
 * ## WHY THIS FILE EXISTS
 *
 * Until 2026-12-05 the cap had NO test of any kind, and it had drifted into being a
 * throttle on the whole job rather than a guard against an abnormal night. Its docblock
 * said "there are ~153 Explorers, so a normal night is well under this" while production
 * held 1,356 decisions for a single date, 997 of them draftable. The number and the prose
 * explaining it disagreed with reality, and nothing failed when they did.
 *
 * So this file pins two different kinds of thing:
 *
 *   1. The MECHANISM, behaviourally: the cap counts model calls, free skips do not charge
 *      it, and work beyond it is reported rather than dropped silently.
 *   2. The NUMBER and the prose about it, so a future reader cannot be misled the same way.
 *
 * The second half is source-level on purpose, matching `governorCron.test.ts`: the property
 * under test is "the registry description and the constant agree", which is a property of
 * the text.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { DraftOutcome } from '../draftContracts';

// ---------------------------------------------------------------------------
// Mocks. Importing runDraftRender for real pulls in the database, the model
// client and half the service graph, so every collaborator is stubbed. Only the
// cap arithmetic is under test here.
// ---------------------------------------------------------------------------

jest.mock('../../../../config/env', () => ({
  env: { explorerGrowth: { growthOsEnabled: true, draftRenderEnabled: true } },
}));
jest.mock('../../../../config/explorerGrowthFlags', () => ({
  isExplorerFeatureEnabled: () => true,
}));
jest.mock('../../../../utils/piiRedaction', () => ({
  redactForLogs: (s: string) => s,
}));
jest.mock('../../../aiMessageService', () => ({ generateMessage: jest.fn() }));
jest.mock('../../../contextGraphService', () => ({ buildCompositeContext: jest.fn() }));
jest.mock('../../../messageValidatorService', () => ({
  validateGeneratedMessage: jest.fn(),
  validateSubjectLine: jest.fn(),
}));
jest.mock('../../../explorerIdentity', () => ({ resolveExplorerBrandId: jest.fn() }));
jest.mock('../../brainRules', () => ({ loadBrainRules: jest.fn() }));
jest.mock('../../explorerBrandVoice', () => ({ resolveExplorerBrandVoice: jest.fn() }));
jest.mock('../../explorerKnowledgeGrounding', () => ({ groundDraft: jest.fn() }));
jest.mock('../../explorerKnowledgeLoader', () => ({ loadExplorerKnowledge: jest.fn() }));
jest.mock('../../governor/openHouseHold', () => ({ isInOpenHouseCountdown: jest.fn() }));
jest.mock('../explorerApproval', () => ({
  enqueueExplorerDraft: jest.fn(),
  loadEarlierExplorerEmails: jest.fn(),
  loadExplorerSignals: jest.fn(),
}));

const repo = {
  commitDraft: jest.fn(),
  countPriorDrafted: jest.fn(),
  loadBrainHistory: jest.fn(),
  loadDecisionById: jest.fn(),
  loadDecisionsForDate: jest.fn(),
  loadRecipientEmail: jest.fn(),
  loadSequenceSteps: jest.fn(),
  recommitDraft: jest.fn(),
};
jest.mock('../draftRepository', () => repo);

const renderer = {
  planDecisionDraft: jest.fn(),
  renderDecisionDraft: jest.fn(),
};
jest.mock('../renderDecisionDraft', () => renderer);

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runDraftRenderBatch, DEFAULT_MAX_GENERATIONS } = require('../runDraftRender');

/** A decision row shaped like the loader returns, with only what the batch reads. */
function decision(n: number): Record<string, unknown> {
  return {
    id: `d${n}`,
    enrollment_id: `e${n}`,
    lead_id: n,
    decision_date: '2026-12-05',
    selected_action: 'SEND_EMAIL',
    selected_campaign_id: null,
    channel: 'email',
    scheduled_email_id: null,
    selected_content_assets: [],
    reason: null,
  };
}

/** An outcome shaped like the renderer returns. */
function outcome(id: string, status: DraftOutcome['status']): DraftOutcome {
  return {
    decision_id: id,
    enrollment_id: `e-${id}`,
    status,
    reason: null,
    scheduled_email_id: null,
    step_index: null,
    issues: [],
  } as DraftOutcome;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the cap counts MODEL CALLS, and reports the work it did not do', () => {
  it('stops generating at the cap and reports the rest as cap_reached', async () => {
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3, 4, 5].map(decision));
    renderer.renderDecisionDraft.mockImplementation((d: { id: string }) =>
      Promise.resolve(outcome(d.id, 'drafted')),
    );

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', maxGenerations: 2 });

    expect(renderer.renderDecisionDraft).toHaveBeenCalledTimes(2);
    expect(res.drafted).toBe(2);
    expect(res.skipped).toBe(3);
    expect(res.by_reason.cap_reached).toBe(3);
  });

  it('REPORTS the truncated decisions rather than dropping them', async () => {
    // The thing that made the old cap invisible is that a truncated run still looked like a
    // successful one. Every decision must come back with an outcome, so the count of what
    // was NOT done is readable.
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3, 4, 5].map(decision));
    renderer.renderDecisionDraft.mockImplementation((d: { id: string }) =>
      Promise.resolve(outcome(d.id, 'drafted')),
    );

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', maxGenerations: 1 });

    expect(res.attempted).toBe(5);
    expect(res.outcomes).toHaveLength(5);
  });

  it('charges the cap for a REJECTED draft, because the model call still happened', async () => {
    // A rejection is a generation that the quality gate refused. It cost money, so it must
    // count, or a night of refusals would bill without ever reaching the ceiling.
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3].map(decision));
    renderer.renderDecisionDraft.mockImplementation((d: { id: string }) =>
      Promise.resolve(outcome(d.id, 'rejected')),
    );

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', maxGenerations: 2 });

    expect(renderer.renderDecisionDraft).toHaveBeenCalledTimes(2);
    expect(res.rejected).toBe(2);
    expect(res.by_reason.cap_reached).toBe(1);
  });

  it('does NOT charge the cap for a free skip, so a WAIT-heavy night still reaches real work', async () => {
    // THE INVARIANT THAT MATTERS MOST. On 2026-12-04 production held 342 WAIT rows against
    // 997 draftable ones. If a skip charged the cap, a night whose early rows were all WAIT
    // would exhaust the budget before reaching a single draftable decision - and the run
    // would report a full cap having drafted nothing.
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3, 4, 5].map(decision));
    renderer.renderDecisionDraft.mockImplementation((d: { id: string }) => {
      const n = Number(d.id.slice(1));
      return Promise.resolve(outcome(d.id, n <= 3 ? 'skipped' : 'drafted'));
    });

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', maxGenerations: 2 });

    // All five were visited: the three skips were free, so both drafts still happened.
    expect(renderer.renderDecisionDraft).toHaveBeenCalledTimes(5);
    expect(res.drafted).toBe(2);
    expect(res.by_reason.cap_reached).toBeUndefined();
  });

  it('runs every decision when the cap is above the population', async () => {
    // The control for the tests above: with headroom, nothing is truncated. A cap that
    // truncated here would mean the arithmetic was off by one rather than that it works.
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3, 4, 5].map(decision));
    renderer.renderDecisionDraft.mockImplementation((d: { id: string }) =>
      Promise.resolve(outcome(d.id, 'drafted')),
    );

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', maxGenerations: 50 });

    expect(res.drafted).toBe(5);
    expect(res.skipped).toBe(0);
    expect(res.by_reason.cap_reached).toBeUndefined();
  });

  it('generates nothing at all in a dry run, whatever the cap says', async () => {
    repo.loadDecisionsForDate.mockResolvedValue([1, 2, 3].map(decision));
    renderer.planDecisionDraft.mockResolvedValue({ ok: true, stepIndex: 0 });

    const res = await runDraftRenderBatch({ decisionDate: '2026-12-05', dryRun: true });

    expect(renderer.renderDecisionDraft).not.toHaveBeenCalled();
    expect(res.attempted).toBe(3);
  });
});

describe('the cap is set above the real population, and says so honestly', () => {
  const ROOT = path.join(__dirname, '..', '..', '..', '..');
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const source = read('services/explorerGrowth/drafts/runDraftRender.ts');
  const registry = read('services/agentRegistrySeed.ts');

  /**
   * Measured on production 2026-12-04: 1,356 decisions for a single decision_date, of which
   * 997 were draftable. The cap must clear the whole row count, not just the draftable part,
   * because the row count is what grows.
   */
  const MEASURED_ROWS_FOR_ONE_DATE = 1356;

  it('clears the measured single-date population with headroom', () => {
    expect(DEFAULT_MAX_GENERATIONS).toBeGreaterThan(MEASURED_ROWS_FOR_ONE_DATE);
  });

  it('is the value this change set, so a silent edit is visible', () => {
    expect(DEFAULT_MAX_GENERATIONS).toBe(2000);
  });

  it('states the MEASURED population instead of the stale ~153 claim', () => {
    // The stale sentence is what hid the throttle. It still appears in the docblock, but
    // only inside a note explaining that it WAS stale - so asserting its plain absence
    // would fail on the very comment that fixes it. The property worth pinning is the
    // positive one: whoever reads this constant next is given the real numbers.
    expect(source).toContain('THE OLD COMMENT WAS STALE');
    expect(source).toContain('1,356 rows for a single decision_date');
    expect(source).toContain('997 are eligible to draft');
  });

  it('still ENFORCES the ceiling rather than merely declaring one', () => {
    expect(source).toContain('generations >= maxGenerations');
    expect(source).toContain("reason: 'cap_reached'");
  });

  it('still logs whether the cap was reached, which is the signal to revisit the number', () => {
    expect(source).toContain('cap_reached: generations >= maxGenerations');
  });

  it('the agent registry description agrees with the constant', () => {
    // A registry description is what somebody reads in Admin > Agents to decide whether a
    // job is behaving. When it disagreed with the code, the code won silently.
    const at = registry.indexOf("agent_name: 'ExplorerDraftRender'");
    expect(at).toBeGreaterThan(-1);
    const entry = registry.slice(at, at + 2600);
    expect(entry).toContain('2000 model calls per run');
    expect(entry).not.toContain('Capped at 200 model calls per run.');
  });
});
