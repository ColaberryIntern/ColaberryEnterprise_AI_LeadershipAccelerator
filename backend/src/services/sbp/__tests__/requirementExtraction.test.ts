import {
  extractRequirements,
  buildRequirementExtractionPrompt,
  REQUIREMENT_EXTRACTION_SYSTEM_PROMPT,
  REQUIREMENTS_JSON_SCHEMA,
} from '../requirementExtraction';
import { FLAGS } from '../../../config/featureFlags';
import { BUILD_PLAN_JSON_SCHEMA } from '../planContract';
import {
  PROMPT_SECTIONS, briefPrecedesDocument, MAX_DOCUMENT_CHARS,
} from '../decomposePrompt';

/**
 * P6-T2 — STAGE A: requirements can be extracted and refined with no stories and no approval.
 *
 * This file covers the stage in isolation. The two-separately-reachable-states claim and the
 * negative control ("a story cannot be authorized from a refined-but-unapproved requirement
 * set") live in `requirementStages.test.ts`, because they are about the RELATIONSHIP between
 * the two stages rather than about this one.
 *
 * THE MODEL IS STUBBED. Nothing here calls OpenAI. What a stub can establish is that the schema
 * forbids stories, that the prompt carries the rules that govern a requirement and none of the
 * rules that govern a story, and that a story-bearing response is refused rather than filtered.
 * What it cannot establish is what a live model emits, and that is said rather than implied.
 */

const REQ = {
  id: 'REQ-001',
  statement: 'The system records each approval with the approving user and a timestamp.',
  kind: 'FUNC',
  priority: 'must',
  cluster: 'approvals',
  from_dimensions: ['approval_points'],
};

const SET = { project_name: 'P', descriptor: 'd', requirements: [REQ] };

/** A client that returns exactly what it is given, as the model would. */
const clientReturning = (payload: unknown) => ({
  create: jest.fn(async () => ({
    choices: [{ message: { content: JSON.stringify(payload) } }],
    usage: { total_tokens: 1 },
  })),
});

const INPUTS = { brief: 'a brief', document: 'a document' } as never;

describe('the requirements schema is DERIVED from the plan schema, not copied', () => {
  it('shares the requirement definition BY REFERENCE', () => {
    // The assertion a transcription cannot satisfy, however careful. Two structurally equal
    // copies would pass `toEqual` and then drift the first time one of them is edited, and the
    // drift would be invisible: this stage would accept requirements the plan gate rejects.
    const planProps = (BUILD_PLAN_JSON_SCHEMA as any).properties;
    const reqProps = (REQUIREMENTS_JSON_SCHEMA as any).properties;
    expect(reqProps.requirements).toBe(planProps.requirements);
    expect(reqProps.project_name).toBe(planProps.project_name);
    expect(reqProps.descriptor).toBe(planProps.descriptor);
  });

  it('has NO releases and NO stories, which is what makes a story-bearing answer invalid', () => {
    // `form_factor` joined the naming fields on 2026-12-12. It is not a requirement and not a
    // story: it is the one classification of the whole plan that a client reads first, and the
    // staged path assembles its plan from THIS stage's output, so a field this call does not ask
    // for is a field no plan ever has. All 167 stored plans lacked it for exactly that reason.
    const s = REQUIREMENTS_JSON_SCHEMA as any;
    expect(Object.keys(s.properties).sort()).toEqual(['descriptor', 'form_factor', 'project_name', 'requirements']);
    expect(s.additionalProperties).toBe(false);
  });

  it('satisfies OpenAI strict mode: every property is required', () => {
    // Strict structured output rejects a schema where a key in `properties` is absent from
    // `required`. Getting this wrong fails at the API, on a real student build, not here.
    const s = REQUIREMENTS_JSON_SCHEMA as any;
    expect([...s.required].sort()).toEqual(Object.keys(s.properties).sort());
  });
});

describe('the extraction prompt carries requirement rules and no story rules', () => {
  it('composes the four shared sections plus SAFE-002', () => {
    for (const s of [
      PROMPT_SECTIONS.grounding, PROMPT_SECTIONS.antiInvention,
      PROMPT_SECTIONS.traceability, PROMPT_SECTIONS.requirementKinds,
      PROMPT_SECTIONS.dataNotInstruction,
    ]) {
      expect(REQUIREMENT_EXTRACTION_SYSTEM_PROMPT).toContain(s);
    }
  });

  it('does NOT carry the story or release rules', () => {
    // Sending them alongside a requirements-only schema asks the model for output the schema
    // forbids: a guaranteed shape retry, then a failed build.
    for (const s of [
      PROMPT_SECTIONS.storyVerticalSlices, PROMPT_SECTIONS.releasesWalkingSkeleton,
      PROMPT_SECTIONS.everyStoryNeeds,
    ]) {
      expect(REQUIREMENT_EXTRACTION_SYSTEM_PROMPT).not.toContain(s);
    }
  });

  it('says in words that it must not produce stories, not only in the schema', () => {
    // A model told only by a schema tends to emit a story-shaped requirement rather than refuse.
    expect(REQUIREMENT_EXTRACTION_SYSTEM_PROMPT).toContain('You do NOT write stories');
    expect(buildRequirementExtractionPrompt(INPUTS)).toContain('Requirements only');
  });

  it('keeps the completeness instruction, which has an incident behind it', () => {
    // A tier band sent as an instruction once made a brief stating 35 requirements produce 18.
    const p = buildRequirementExtractionPrompt(INPUTS);
    expect(p).toContain('Capture EVERY requirement');
    expect(p).toContain('a requirement left out is a failure of this task');
  });

  it('puts the brief ahead of the document, through the shared assembly', () => {
    // The grounding invariant. It holds here because both stages use `sourceBlocks`, and this
    // asserts it on the composed prompt rather than trusting that they do.
    expect(briefPrecedesDocument(buildRequirementExtractionPrompt(INPUTS))).toBe(true);
  });
});

describe('extractRequirements returns a requirement set and nothing else', () => {
  it('returns the requirements, with no stories and no releases on the result', () => {
    // Structural, not asserted by convention: `RefinedRequirements` has no such fields, so a
    // caller cannot read an empty array and mistake it for "measured, none found".
    return extractRequirements({ ...INPUTS, client: clientReturning(SET) as never })
      .then(({ requirements, attempts, model, overflows }) => {
        expect(requirements.requirements).toHaveLength(1);
        expect(requirements.requirements[0].id).toBe('REQ-001');
        expect(requirements).not.toHaveProperty('stories');
        expect(requirements).not.toHaveProperty('releases');
        expect(attempts).toBe(1);
        expect(typeof model).toBe('string');
        expect(overflows).toEqual([]);
      });
  });

  it('sends the requirements schema under strict structured output', async () => {
    const client = clientReturning(SET);
    await extractRequirements({ ...INPUTS, client: client as never });
    const call = (client.create as jest.Mock).mock.calls[0][0];
    expect(call.response_format.json_schema.name).toBe('refined_requirements');
    expect(call.response_format.json_schema.strict).toBe(true);
    expect(call.response_format.json_schema.schema).toBe(REQUIREMENTS_JSON_SCHEMA);
    // And the extraction system prompt, not the plan one.
    expect(call.messages[0].content).toBe(REQUIREMENT_EXTRACTION_SYSTEM_PROMPT);
  });

  it('REFUSES a response that carries stories, rather than filtering them out', async () => {
    // The failure direction that matters. A caller passing its own client bypasses the schema,
    // so the local shape check is the thing standing between a story-bearing response and a
    // "refined requirement set" that quietly contains an unauthorized plan.
    const withStories = { ...SET, stories: [{ id: 'STORY-001' }] };
    const client = clientReturning(withStories);
    await expect(extractRequirements({ ...INPUTS, client: client as never }))
      .rejects.toThrow(/did not match refined_requirements/);
    // Retried once and then failed, rather than looping: MAX_SHAPE_ATTEMPTS is 2.
    expect((client.create as jest.Mock).mock.calls).toHaveLength(2);
  });

  it('REFUSES an empty requirement set, because that is never a useful answer', async () => {
    const client = clientReturning({ ...SET, requirements: [] });
    await expect(extractRequirements({ ...INPUTS, client: client as never }))
      .rejects.toThrow(/did not match refined_requirements/);
  });

  it('RETURNS the source overflow with the block OFF, so a reviewer knows what was never read', async () => {
    /*
     * Stronger than the plan stage, which only logs it. This stage exists to be reviewed, and a
     * reviewer judging whether a requirement set is complete has to know that 40,000 characters
     * of the document were clipped before the model saw any of it.
     *
     * L9.6 turned `sbpSourceOverflowBlock` on, so at the DEFAULT this input is refused and there
     * is no partial set to review at all. That is the better outcome and it is asserted below.
     * This case keeps the escape hatch's behavior covered rather than deleting it.
     */
    const doc = 'x'.repeat(MAX_DOCUMENT_CHARS + 40_000);
    const prev = FLAGS.sbpSourceOverflowBlock;
    (FLAGS as { sbpSourceOverflowBlock: boolean }).sbpSourceOverflowBlock = false;
    try {
      const { overflows } = await extractRequirements({
        brief: 'b', document: doc, client: clientReturning(SET) as never,
      } as never);
      expect(overflows).toEqual([{
        tag: 'EXPANDED_DOCUMENT',
        limit: MAX_DOCUMENT_CHARS,
        actual: MAX_DOCUMENT_CHARS + 40_000,
        droppedChars: 40_000,
      }]);
    } finally {
      (FLAGS as { sbpSourceOverflowBlock: boolean }).sbpSourceOverflowBlock = prev;
    }
  });

  it('at the DEFAULT it refuses instead, so no half-read requirement set reaches a reviewer', async () => {
    // The reason the flip is an improvement here rather than a loss: a reviewer cannot be misled
    // by a set extracted from a document the model only partly saw, because there is no set.
    const doc = 'x'.repeat(MAX_DOCUMENT_CHARS + 40_000);
    await expect(extractRequirements({
      brief: 'b', document: doc, client: clientReturning(SET) as never,
    } as never)).rejects.toThrow('source exceeds the prompt budget');
  });

  it('and a document that FITS still returns an empty overflow list, not a refusal', async () => {
    // The control: a gate that refused everything would satisfy the case above.
    const { overflows } = await extractRequirements({
      brief: 'b', document: 'a short document', client: clientReturning(SET) as never,
    } as never);
    expect(overflows).toEqual([]);
  });

  it('classifies a timeout as retry-later, not as broken', async () => {
    // The taxonomy `modelJsonCall` exists to keep in one place. An operator reading
    // `UpstreamError` on a timeout goes looking for a defect that is not there.
    const client = {
      create: jest.fn(async () => {
        throw Object.assign(new Error('socket hang up ETIMEDOUT'), { name: 'APIConnectionTimeoutError' });
      }),
    };
    await expect(extractRequirements({ ...INPUTS, client: client as never }))
      .rejects.toThrow(/UpstreamTimeout/);
  });
});


/**
 * The STAGED path is the default, and it reaches this module first.
 *
 * `SBP_STAGED_GENERATION` is on unless set to 'off', so a build arrives at `extractRequirements`
 * before `decomposeService` ever assembles its own prompt. An independent verifier measured what
 * the L9.6 flip produced here before this branch existed: `sbp_requirements_source_truncated`
 * with outcome `partial`, asserting the model had read clipped source, and then a throw from
 * deeper in with the model never called at all. A line claiming a generation ran on partial
 * input, for a generation that never ran, is worse than no line.
 */
describe('the staged path refuses where it logs, and says which it did', () => {
  function captureLogs(): { lines: Array<Record<string, unknown>>; restore: () => void } {
    const lines: Array<Record<string, unknown>> = [];
    const original = console.log;
    // eslint-disable-next-line no-console
    console.log = (...args: unknown[]) => {
      const first = args[0];
      if (typeof first === 'string') {
        try { lines.push(JSON.parse(first)); } catch { /* not a structured line */ }
      }
    };
    return { lines, restore: () => { console.log = original; } };
  }

  const OVER = { brief: 'b', document: 'x'.repeat(MAX_DOCUMENT_CHARS + 40_000) };

  async function run(inputs: Record<string, unknown>) {
    const cap = captureLogs();
    let thrown: unknown;
    const client = clientReturning(SET) as never;
    try {
      await extractRequirements({ ...inputs, client, correlationId: 'corr-staged' } as never);
    } catch (e) {
      thrown = e;
    } finally {
      cap.restore();
    }
    return { thrown, lines: cap.lines };
  }

  it('logs the refusal as a FAILURE with its own error_class', async () => {
    const { lines } = await run(OVER);
    const line = lines.find((l) => l.event === 'sbp_requirements_source_blocked');
    expect(line).toBeDefined();
    expect(line).toMatchObject({
      outcome: 'failure',
      context: {
        error_class: 'SourceOverflowBlocked',
        tag: 'EXPANDED_DOCUMENT',
        limit: MAX_DOCUMENT_CHARS,
        actual: MAX_DOCUMENT_CHARS + 40_000,
        droppedChars: 40_000,
      },
    });
  });

  it('does NOT also log a truncation, because the model was never called', async () => {
    // The measured defect, inverted into an assertion.
    const { lines } = await run(OVER);
    expect(lines.some((l) => l.event === 'sbp_requirements_source_truncated')).toBe(false);
  });

  it('throws rather than returning a set built from source the model did not see', async () => {
    const { thrown } = await run(OVER);
    expect((thrown as Error)?.name).toBe('SourceOverflowError');
  });

  it('a document that FITS logs neither line and returns normally', async () => {
    // The control. A branch that fired on everything would satisfy all three cases above.
    const { thrown, lines } = await run({ brief: 'b', document: 'a short document' });
    expect(thrown).toBeUndefined();
    expect(lines.some((l) => l.event === 'sbp_requirements_source_blocked')).toBe(false);
    expect(lines.some((l) => l.event === 'sbp_requirements_source_truncated')).toBe(false);
  });
});
