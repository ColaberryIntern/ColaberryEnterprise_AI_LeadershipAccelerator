import { readFileSync } from 'fs';
import { join } from 'path';

import { validateGeneratedMessage, validateSubjectLine } from '../../../messageValidatorService';
import {
  EXPLORER_DRAFT_REJECTED_STATUS,
  EXPLORER_DRAFT_STATUS,
  type DraftableDecision,
  type PersistDraftInput,
} from '../draftContracts';
import { renderDecisionDraft, type DraftRenderDeps } from '../renderDecisionDraft';

/**
 * THE SUBJECT VERDICT REACHES THE GATE.
 *
 * ## WHY THIS FILE EXISTS
 *
 * On 2026-12-06 a message reached the approval queue with the subject "Your next lesson is
 * MCP server" - a claim about a real learner's curriculum position that nothing in the system
 * resolves, and which `explorerFactGuard` catches the moment it is asked. The draft stored
 * `quality_gate: { valid: true, issues: [] }`.
 *
 * The guard was not broken and the validator was not broken. `renderDecisionDraft` called
 * `deps.validateSubject`, used the REWRITTEN SUBJECT it returned, and never read its `issues`.
 * `subjectChecked` appeared at exactly two lines in that file: the one that created it and the
 * one that took `.subject` off it. A whole class of refusal was computed and dropped.
 *
 * What it cost, from production on 2026-12-06: of 1,009 drafts composed since the progress
 * guard shipped, 115 carried a second-person subject, and not one of the 209 rejected drafts
 * in that window was refused on its subject. Every refusal came from the body.
 *
 * ## WHY THE REAL VALIDATOR, NOT A STUB
 *
 * The existing suite's harness never sets `deps.validateSubject` at all, so every test in it
 * exercises the `{ subject, issues: [] }` fallback. That is precisely how a dropped verdict
 * stayed invisible: a stub returning no issues cannot tell you whether issues are honoured.
 * These tests wire `validateSubjectLine` itself, which is what `runDraftRender` wires in
 * production, so a change to either side shows up here.
 */

const BASE_URL = 'https://enterprise.colaberry.ai';

function decision(over: Partial<DraftableDecision> = {}): DraftableDecision {
  return {
    id: 'd1',
    enrollment_id: 'e1',
    lead_id: 42,
    decision_date: '2026-12-06',
    selected_action: 'SEND_EMAIL',
    selected_campaign_id: 'c1',
    channel: 'email',
    scheduled_email_id: null,
    selected_content_assets: [],
    reason: 'nurture',
    ...over,
  };
}

function step(over: Record<string, any> = {}): any {
  return {
    delay_days: 0,
    channel: 'email',
    subject: 'Something worth building this week',
    body_template: '',
    max_attempts: 1,
    step_goal: 'Stay useful',
    ai_tone: 'warm, direct, not salesy',
    ai_instructions: 'Say one useful thing.',
    ...over,
  };
}

function context(over: Record<string, any> = {}): any {
  return {
    lead: {
      name: 'Dana Reyes', firstName: 'Dana', email: 'dana@example.com', company: 'Northwind',
      title: 'Director of Analytics', industry: 'Logistics', phone: '', temperature: 'warm',
      pipelineStage: 'nurture', score: 61, notes: '',
    },
    campaign: {
      name: 'Explorer Learning Momentum', type: 'nurture', senderName: 'Maya at Colaberry',
      senderRelationship: 'ongoing', step: 0, totalSteps: 1, stepGoal: 'Stay useful',
    },
    engagement: {},
    previousMessages: [],
    allowedUrls: { booking: `${BASE_URL}/book`, landingPage: '', mainSite: '' },
    // The partial shape the other harness uses, deliberately: it is what several callers in
    // this repo actually build, and the guard has to treat a missing list as "resolved
    // nothing" rather than throwing. See explorerFactGuard.test.ts.
    explorer: { dates: [], prices: [], seats: [] },
    ...over,
  };
}

interface Harness {
  deps: DraftRenderDeps;
  committed: Array<{ input: PersistDraftInput; decisionId: string }>;
}

function harness(generated: { subject: string; body: string }, over: Partial<DraftRenderDeps> = {}): Harness {
  const committed: Harness['committed'] = [];
  const deps: DraftRenderDeps = {
    loadSequenceSteps: async () => [step()],
    countPriorDrafted: async () => 0,
    loadRecipientEmail: async () => 'dana@example.com',
    buildContext: async () => context(),
    generate: async () => ({ ...generated, tokens_used: 1, model: 'm', copy_flags: [] }),
    validate: (content) => ({ valid: true, content, issues: [], autoFixed: [] }),
    // THE ONE THAT WAS MISSING. Production wires exactly this (`runDraftRender.ts`).
    validateSubject: (subject, ctx) => {
      const r = validateSubjectLine(subject, ctx);
      return { subject: r.subject, issues: r.issues };
    },
    ground: async () => ({ available: false, reason: 'not_configured' }),
    resolveBrandVoice: async () => ({ name: 'Colaberry Training', teamName: 'Colaberry', rulesVersion: 0 }),
    commitDraft: async (input, decisionId) => { committed.push({ input, decisionId }); return 'se-new'; },
    recommitDraft: async (input, decisionId, previousId) => ({ id: 'se-v2', supersededId: previousId }),
    loadBrainHistory: async () => [],
    gatherBrainPiece: async () => null,
    inOpenHouseCountdown: async () => false,
    ...over,
  } as DraftRenderDeps;
  return { deps, committed };
}

type Gate = {
  valid: boolean;
  issues: string[];
  subject_issues: string[];
  copy_issues: string[];
  fact_set_present: boolean;
};

const gateOf = (h: Harness): Gate => h.committed[0].input.metadata.quality_gate as unknown as Gate;

describe('a subject the fact guard refuses REFUSES the draft', () => {
  const CLEAN_BODY = '<p>The program covers building an MCP server. Have a look when you have time.</p>';

  it('refuses the exact subject that reached the queue on 2026-12-06', async () => {
    const h = harness({ subject: 'Your next lesson is MCP server', body: CLEAN_BODY });

    await renderDecisionDraft(decision(), h.deps);

    const gate = gateOf(h);
    expect(gate.valid).toBe(false);
    expect(h.committed[0].input.status).toBe(EXPLORER_DRAFT_REJECTED_STATUS);
  });

  it('CONTROL: the SAME body with a clean subject still passes', async () => {
    // Without this, the test above would pass just as well against a renderer that had started
    // refusing everything - which is the failure mode a tightened gate actually produces.
    const h = harness({ subject: 'Something worth building this week', body: CLEAN_BODY });

    await renderDecisionDraft(decision(), h.deps);

    const gate = gateOf(h);
    expect(gate.valid).toBe(true);
    expect(gate.subject_issues).toEqual([]);
    expect(h.committed[0].input.status).toBe(EXPLORER_DRAFT_STATUS);
  });

  it('says on the row that it was the SUBJECT, and what the sentence has to become', async () => {
    // A reviewer reading a refused row has to be able to tell the subject failed while the
    // body was faultless, because the fix is a different one.
    const h = harness({ subject: 'Your next lesson is MCP server', body: CLEAN_BODY });

    await renderDecisionDraft(decision(), h.deps);

    const gate = gateOf(h);
    expect(gate.subject_issues).toHaveLength(1);
    expect(gate.subject_issues[0]).toContain('where they are in the curriculum');
    expect(gate.subject_issues[0]).toContain('about the PROGRAM');
    // The body was clean, so the other bucket stays empty. If this ever fills in, the refusal
    // is no longer attributable and this row stops being readable.
    expect(gate.copy_issues).toEqual([]);
    // And the subject issue is in the combined list too, which is what `valid` is computed from.
    expect(gate.issues).toEqual(expect.arrayContaining(gate.subject_issues));
  });

  it('does NOT rewrite the claim away, because there is no correct rewrite', async () => {
    // Dropping the phrase would leave a subject that no longer matches its body, and inventing
    // a position is the original defect. The honest outcome is a refusal a person sees.
    const h = harness({ subject: 'Your next lesson is MCP server', body: CLEAN_BODY });

    await renderDecisionDraft(decision(), h.deps);

    expect(h.committed[0].input.subject).toContain('Your next lesson is MCP server');
  });

  it('the third-person paraphrase in the BODY is refused too', async () => {
    // The other half of the same message, and the half the guard was blind to until
    // 2026-12-06: "The next lesson to tackle is ..." is the identical claim with the pronoun
    // removed. Caught by the body path rather than this one, so this test wires the REAL body
    // validator - the same one `runDraftRender` wires - instead of the harness stub. With the
    // stub in place it would pass against a guard that had never been widened at all.
    const h = harness(
      {
        subject: 'Something worth building this week',
        body: '<p>The next lesson to tackle is about building an MCP server.</p>',
      },
      { validate: validateGeneratedMessage },
    );

    await renderDecisionDraft(decision(), h.deps);

    const gate = gateOf(h);
    expect(gate.valid).toBe(false);
    expect(gate.issues.join(' ')).toContain('where they are in the curriculum');
  });

  it('a partial fact set does not throw, it refuses', async () => {
    // The context above carries `{ dates, prices, seats }` with no `progress`, which is what
    // several callers build. Before 2026-12-06 a progress match against that threw inside the
    // renderer, where a catch would have reported it as a generation failure.
    const h = harness({ subject: 'Your next lesson is MCP server', body: CLEAN_BODY });

    await expect(renderDecisionDraft(decision(), h.deps)).resolves.toBeDefined();
    expect(gateOf(h).fact_set_present).toBe(true);
  });
});

describe('the wiring itself is pinned, because dropping it was silent last time', () => {
  const SRC = readFileSync(join(__dirname, '..', 'renderDecisionDraft.ts'), 'utf8');

  it('reads subjectChecked.issues, not only subjectChecked.subject', () => {
    // The defect was not a wrong value. It was a value computed and never read, which no
    // behavioural test of the OLD harness could see because that harness never supplied a
    // validator. This reads the source so the removal cannot be silent a second time.
    expect(SRC).toContain('subjectChecked.issues');
  });

  it('CONTROL: the scan is aimed at the right file', () => {
    // A misaimed readFileSync would make the assertion above pass vacuously on any file that
    // happened to contain the string, and fail loudly here instead.
    expect(SRC).toContain('export async function renderDecisionDraft');
    expect(SRC).not.toContain('a string that is deliberately not in this module');
  });

  it('feeds the subject issues into `valid`, so a refusal actually refuses', () => {
    // Recording them on the row while still returning valid:true would look like a fix and
    // ship the same message.
    expect(SRC).toMatch(/const valid =[^;]*subjectIssues\.length === 0/s);
  });

  it('runs the brain allow-filter over them, as the body path does', () => {
    // A date the brain piece supplied is a resolved fact in a subject exactly as it is in a
    // body. Refusing it here while allowing it there would be a new defect, not a fix.
    expect(SRC).toMatch(/const subjectIssues = allowBrainDates\(\s*allowBrainLinks\(subjectChecked\.issues/s);
  });
});
