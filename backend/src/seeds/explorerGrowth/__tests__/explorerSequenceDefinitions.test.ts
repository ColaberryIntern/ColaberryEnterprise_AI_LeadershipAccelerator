import {
  EXPLORER_SEQUENCES,
  definedSequenceNames,
  NEVER_STATE_CLAUSE,
} from '../explorerSequenceDefinitions';
import { EXPLORER_CAMPAIGNS } from '../explorerCampaignDefinitions';
import { validateSequenceSteps } from '../../../services/sequenceService';
import { EMPTY_FACT_SET, explorerFactIssues } from '../../../services/explorerGrowth/explorerFactGuard';

/**
 * EPIC 6 T002.
 *
 * WHAT THESE TESTS DO NOT PROVE, said first so nobody mistakes the scope: the
 * engine GENERATES the message from `ai_instructions` at send time. Scanning
 * those instructions tests the prompt, not the artifact. A model that invents a
 * price at render time passes every assertion below.
 *
 * What they do prove: the steps are structurally valid, no SMS or voice field
 * leaked in, the prohibition reaches every step, and no literal that ships
 * as-written carries a claim we are not authoritative for.
 */

describe('every campaign has a sequence, and vice versa', () => {
  it('matches the campaign definitions one to one', () => {
    expect(definedSequenceNames().sort()).toEqual(EXPLORER_CAMPAIGNS.map((c) => c.sequenceName).sort());
  });

  it('has eight, with unique names', () => {
    expect(EXPLORER_SEQUENCES).toHaveLength(8);
    expect(new Set(definedSequenceNames()).size).toBe(8);
  });
});

describe('the steps are structurally valid', () => {
  it.each(EXPLORER_SEQUENCES.map((s) => [s.name, s] as const))(
    '%s passes validateSequenceSteps',
    (_name, seq) => {
      // The real validator, not a reimplementation: max 12 steps, non-decreasing
      // delays, 2-day minimum gap, 45-day cap.
      const result = validateSequenceSteps(seq.steps);
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
    },
  );

  it('carries an empty body_template on every step — the engine renders the copy', () => {
    // Non-optional on the interface, so it must be present; empty because
    // ai_instructions is the content source.
    for (const seq of EXPLORER_SEQUENCES) {
      for (const s of seq.steps) expect(s.body_template).toBe('');
    }
  });

  it('has at least one step in every sequence', () => {
    for (const seq of EXPLORER_SEQUENCES) expect(seq.steps.length).toBeGreaterThan(0);
  });
});

describe('email only — SMS and voice stay blocked pending compliance sign-off', () => {
  it('sets channel email on every step', () => {
    for (const seq of EXPLORER_SEQUENCES) {
      for (const s of seq.steps) expect(s.channel).toBe('email');
    }
  });

  it.each(['sms_template', 'voice_prompt', 'voice_agent_type', 'fallback_channel'] as const)(
    'never sets %s',
    (field) => {
      // Opt-in wording for SMS and voice has no compliance sign-off. A step
      // carrying one of these fields would be ready to use the moment a channel
      // flag flipped, which is exactly the wrong default.
      for (const seq of EXPLORER_SEQUENCES) {
        for (const s of seq.steps) expect(s[field]).toBeUndefined();
      }
    },
  );
});

describe('the prohibition reaches every step', () => {
  it('appends the clause verbatim to all instructions', () => {
    for (const seq of EXPLORER_SEQUENCES) {
      for (const s of seq.steps) expect(s.ai_instructions).toContain(NEVER_STATE_CLAUSE);
    }
  });

  it('names every category we are not authoritative for', () => {
    // If one is dropped from the clause, it silently stops being prohibited in
    // all 24 steps at once.
    for (const term of ['cohort date', 'price', 'payment deadline', 'seat count', 'consented']) {
      expect(NEVER_STATE_CLAUSE).toContain(term);
    }
  });

  it('is one shared constant, not eight copies that can drift', () => {
    const clauses = EXPLORER_SEQUENCES.flatMap((s) =>
      s.steps.map((st) => st.ai_instructions!.slice(-NEVER_STATE_CLAUSE.length)),
    );
    expect(new Set(clauses).size).toBe(1);
  });
});

describe('literals that ship as written carry no claim', () => {
  const subjects = EXPLORER_SEQUENCES.flatMap((s) => s.steps.map((st) => st.subject));

  it('found subjects to check', () => {
    expect(subjects.length).toBeGreaterThan(7);
  });

  it.each([
    ['a price', /\$\s?\d/],
    ['a date', /\d{4}-\d{2}-\d{2}|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i],
    ['a guarantee', /guarantee/i],
    ['a seat count', /\d+\s*(seats?|spots?|places?)/i],
  ])('no subject states %s', (_label, pattern) => {
    // Subjects are the one part of a step that reaches the recipient verbatim,
    // so this assertion is real rather than a proxy — unlike the same scan over
    // ai_instructions, which only tests the prompt.
    for (const s of subjects) expect(s).not.toMatch(pattern as RegExp);
  });

  it('keeps subjects short enough not to truncate in a client', () => {
    for (const s of subjects) expect(s.length).toBeLessThanOrEqual(60);
  });
});

/**
 * THE SEEDED COPY MUST SURVIVE THE GUARD THAT JUDGES THE GENERATED COPY.
 *
 * Added 2026-12-06, after a message reached the approval queue claiming "Your next lesson is
 * MCP server". The subject was not the model's invention: step 0 of Explorer Learning Momentum
 * was SEEDED with the literal subject "Your next lesson", and that literal is also the
 * last-resort fallback `renderDecisionDraft` uses when the model returns no subject. So the
 * seeded fallback was itself a claim the fact guard refuses on sight, and a draft that fell
 * back to it could only ever be rejected.
 *
 * The instruction was worse than the subject. It said "Name the next lesson supplied in the
 * context" - and nothing supplies one. `ExplorerFactSet.progress` is empty for every learner
 * because no curriculum position is resolvable. The prompt asked for a fact the system does not
 * hold, so a fluent generator answered it the only way it can, by inventing one.
 *
 * Scanning `ai_instructions` normally proves nothing about the artifact (the file header above
 * says so, correctly). This block is the exception, because the defect is IN the instruction:
 * an instruction that demands an unresolvable fact guarantees a fabricated one, and no
 * downstream guard can repair that - it can only refuse everything the prompt produces. In the
 * two days before this was found, 74 drafts were refused for a progress claim.
 */
describe('no seeded copy or prompt asks for a curriculum position', () => {
  const subjects = EXPLORER_SEQUENCES.flatMap((s) => s.steps.map((st) => st.subject || ''));
  const instructions = EXPLORER_SEQUENCES.flatMap((s) => s.steps.map((st) => st.ai_instructions || ''));

  it('CONTROL: there are subjects and instructions to scan', () => {
    // Without this, every assertion below passes vacuously if the shape ever changes.
    expect(subjects.filter(Boolean).length).toBeGreaterThan(7);
    expect(instructions.filter(Boolean).length).toBeGreaterThan(7);
  });

  it('CONTROL: the guard being used here still catches the sentence that caused this', () => {
    // Proves the scan is aimed at a live guard rather than one that has been emptied out.
    expect(explorerFactIssues('Your next lesson is MCP server', EMPTY_FACT_SET)).toHaveLength(1);
  });

  it('no seeded SUBJECT is a claim the fact guard refuses', () => {
    // Subjects reach the recipient verbatim and are the fallback when the model returns none,
    // so this is a real assertion rather than a proxy for one.
    for (const s of subjects) {
      expect({ subject: s, issues: explorerFactIssues(s, EMPTY_FACT_SET) }).toEqual({ subject: s, issues: [] });
    }
  });

  it('no step INSTRUCTS the model to name a lesson, module or position', () => {
    for (const text of instructions) {
      expect(text).not.toMatch(/name the next (lesson|module|chapter|class)/i);
      expect(text).not.toMatch(/their (next|current) (lesson|module|chapter)/i);
      expect(text).not.toMatch(/where they are in the (curriculum|course|program)(?!, )/i);
    }
  });

  it('the momentum step now tells the model it must NOT claim a position', () => {
    // The replacement is not merely the removal of the old instruction. Deleting the sentence
    // would leave a step whose whole purpose invites the claim; the prohibition has to be said.
    const momentum = EXPLORER_SEQUENCES.find((s) => s.name === 'Explorer Learning Momentum');
    expect(momentum).toBeDefined();
    const text = momentum!.steps[0].ai_instructions || '';
    expect(text).toMatch(/NEVER tell them where they are in the curriculum/);
    expect(text).toMatch(/about the PROGRAM/);
  });
});
