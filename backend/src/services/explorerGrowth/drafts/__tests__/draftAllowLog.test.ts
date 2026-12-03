/**
 * The allow-log, which nothing guarded until now.
 *
 * WHY IT EXISTS. `messageValidatorService` only knows the two Colaberry hosts,
 * so a builder's public case study reads to it as an unknown URL. The Explorer
 * renderer legitimately drops that issue when the link is on the piece's own
 * allowed list, then persists the FILTERED result. Both halves are correct. The
 * problem was that only the refusal was ever logged: a reader saw
 * `[Validator] N issue(s) found: Unknown URL found: ...` beside a row recording
 * `issues: []` and concluded the gate had laundered an unapproved link. That
 * conclusion was investigated, written up, filed as a defect, and withdrawn
 * once the row's own `allowed_links` disproved it.
 *
 * `renderDecisionDraft.ts:614-620` now logs the allow decision too. It had NO
 * test, so deleting it would have been silent, and the next reader would have
 * been misled exactly as the last one was. This is that test.
 *
 * THE PAIRING IS THE POINT. Each case asserts the log AND the persisted row
 * together, because the thing that misled a reader was the two of them read
 * side by side, not either one alone.
 */
import type { SequenceStep } from '../../../../models/FollowUpSequence';
import {
  EXPLORER_DRAFT_REJECTED_STATUS,
  EXPLORER_DRAFT_STATUS,
  type DraftableDecision,
  type PersistDraftInput,
} from '../draftContracts';
import { renderDecisionDraft, type DraftRenderDeps } from '../renderDecisionDraft';

/** A builder case study: a real host the general validator does not know. */
const BUILDER_URL = 'https://hire.refactored.ai/case-studies/online-learning-management-system';
const UNKNOWN_URL_ISSUE = `Unknown URL found: ${BUILDER_URL}`;

function step(): SequenceStep {
  return {
    delay_days: 0,
    channel: 'email',
    subject: 'This week in AI, for practitioners',
    body_template: '',
    max_attempts: 1,
    step_goal: 'Stay useful to someone not currently in a lesson',
    ai_tone: 'warm, direct, not salesy',
    ai_instructions: 'General nurture for a learner who is not mid-lesson.',
  };
}

function decision(): DraftableDecision {
  return {
    id: 'd1',
    enrollment_id: 'e1',
    lead_id: 42,
    decision_date: '2026-10-27',
    selected_action: 'SEND_EMAIL',
    selected_campaign_id: 'c1',
    channel: 'email',
    scheduled_email_id: null,
    selected_content_assets: [],
    reason: 'nurture',
  };
}

function context(): any {
  return {
    lead: {
      name: 'Dana Reyes', firstName: 'Dana', email: 'dana@example.com', company: 'Northwind',
      title: 'Director of Analytics', industry: 'Logistics', phone: '', temperature: 'warm',
      pipelineStage: 'nurture', score: 61, notes: '',
    },
    campaign: {
      name: 'Explorer Weekly Intelligence Digest', type: 'nurture',
      senderName: 'Colaberry Enterprise AI team', senderRelationship: 'ongoing',
      step: 0, totalSteps: 3, stepGoal: 'Stay useful',
    },
    engagement: {},
    previousMessages: [],
    allowedUrls: { booking: 'https://enterprise.colaberry.ai/book', landingPage: '', mainSite: '' },
    explorer: { dates: [], prices: [], seats: [] },
  };
}

/**
 * @param issues what the general validator raises, BEFORE the renderer filters.
 * @param allowedLinks what the shelf permits. The two together are the whole test.
 */
function harness(issues: string[], allowedLinks: string[]) {
  const committed: Array<{ input: PersistDraftInput }> = [];
  const deps: DraftRenderDeps = {
    loadSequenceSteps: async () => [step()],
    countPriorDrafted: async () => 0,
    loadRecipientEmail: async () => 'dana@example.com',
    buildContext: async () => context(),
    generate: async () => ({
      subject: 'Generated subject',
      body: '<p>Generated body</p>',
      tokens_used: 400,
      model: 'gpt-x',
      copy_flags: [],
    }),
    // `valid: false` with issues is what the real validator returns when it
    // finds an unknown URL. The renderer's job is to decide what survives.
    validate: (content) => ({ valid: issues.length === 0, content, issues, autoFixed: [] }),
    ground: async () => ({ available: false, reason: 'not_configured' }),
    resolveBrandVoice: async () => ({
      name: 'Colaberry Enterprise AI Division',
      teamName: 'Colaberry Enterprise AI',
      rulesVersion: 0,
    }),
    commitDraft: async (input) => { committed.push({ input }); return 'se-new'; },
    recommitDraft: async (input) => { committed.push({ input }); return { id: 'se-v2', supersededId: 'x' }; },
    loadBrainHistory: async () => [],
    gatherBrainPiece: async (piece) => (piece === 'builder_spotlight'
      ? { piece, block: 'A BUILDER AND WHAT THEY BUILT', allowedLinks, itemId: 'builder-7' }
      : null),
    inOpenHouseCountdown: async () => false,
  };
  return { deps, committed };
}

const allowLines = (spy: jest.SpyInstance): string[] => spy.mock.calls
  .map((c) => String(c[0]))
  .filter((line) => line.includes('ALLOWED by the'));

let logSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;
beforeEach(() => {
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); });

describe('an issue the shelf permits is logged as allowed AND persisted as clean', () => {
  it('states which issue was allowed, on whose authority, and records no issue on the row', async () => {
    const h = harness([UNKNOWN_URL_ISSUE], [BUILDER_URL]);

    const out = await renderDecisionDraft(decision(), h.deps);

    // The log half. DELETING the allowedByBrain block fails exactly this.
    const lines = allowLines(logSpy);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('1 validator issue(s) ALLOWED by the builder_spotlight shelf');
    expect(lines[0]).toContain(BUILDER_URL);

    // The row half, read in the same test because the pair is what misled a reader.
    expect(h.committed).toHaveLength(1);
    expect((h.committed[0].input.metadata as any).quality_gate.issues).toEqual([]);
    expect(h.committed[0].input.status).toBe(EXPLORER_DRAFT_STATUS);
    expect(out.status).toBe('drafted');
  });

  it('CONTROL: the fixture really does put that URL on the shelf, so it was genuinely challenged', async () => {
    // Without this the case above could pass because the URL was never an
    // issue at all, rather than because the shelf allowed it.
    const h = harness([UNKNOWN_URL_ISSUE], [BUILDER_URL]);
    await renderDecisionDraft(decision(), h.deps);
    const brain = (h.committed[0].input.metadata as any).brain_pick;
    expect(brain.allowed_links).toContain(BUILDER_URL);
    expect(brain.piece).toBe('builder_spotlight');
  });
});

describe('an issue the shelf does NOT permit is neither allowed nor hidden', () => {
  it('logs no allow line and lets the issue reach the persisted row', async () => {
    // Same issue, but the shelf permits a different link. This is the case the
    // withdrawn defect claimed was happening, asserted so that if it ever
    // starts happening the suite says so.
    const h = harness([UNKNOWN_URL_ISSUE], ['https://enterprise.colaberry.ai/portal/events']);

    const out = await renderDecisionDraft(decision(), h.deps);

    expect(allowLines(logSpy)).toEqual([]);
    expect((h.committed[0].input.metadata as any).quality_gate.issues).toContain(UNKNOWN_URL_ISSUE);
    expect(h.committed[0].input.status).toBe(EXPLORER_DRAFT_REJECTED_STATUS);
    expect(out.status).toBe('rejected');
  });

  it('logs no allow line when the shelf permits nothing at all', async () => {
    const h = harness([UNKNOWN_URL_ISSUE], []);
    await renderDecisionDraft(decision(), h.deps);
    expect(allowLines(logSpy)).toEqual([]);
    expect((h.committed[0].input.metadata as any).quality_gate.issues).toContain(UNKNOWN_URL_ISSUE);
  });
});

describe('the log is conditional, not decorative', () => {
  it('says nothing when the validator raised nothing', async () => {
    /*
     * This is the assertion that catches the OTHER failure direction. The first
     * case catches deletion of the block; this catches making it
     * unconditional, which would print "0 validator issue(s) ALLOWED" on every
     * clean draft and turn a meaningful line into noise that gets filtered out
     * and then ignored - which is how the original line stopped being read.
     */
    const h = harness([], [BUILDER_URL]);

    const out = await renderDecisionDraft(decision(), h.deps);

    expect(allowLines(logSpy)).toEqual([]);
    expect((h.committed[0].input.metadata as any).quality_gate.issues).toEqual([]);
    expect(out.status).toBe('drafted');
  });
});
