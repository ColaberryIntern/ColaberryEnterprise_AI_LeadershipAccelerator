/**
 * THE SHIPPED SCAFFOLD'S OUTPUT MUST PASS THE SHIPPED CONTRACT.
 *
 * ## The defect this closes, which this change itself introduced
 *
 * `demoKit.ts` ships four files to every student: the engine, the scaffold, the standalone
 * builder, and the contract document. The spec contract moved to v2 when the trust standard
 * landed, and `demoRender.ts` now REFUSES anything that is not `schema_version: 2` with an
 * `events` array. The generator was updated. **The scaffold was not**, and neither was the
 * contract document the student reads: both still said version 1, and the scaffold emitted no
 * events at all.
 *
 * So a student following this kit's own instructions produced a file the kit's own engine
 * rendered without a timeline and the platform's public route rejected outright. Nothing caught
 * it, because `demoKit.drift.test.ts` compares the generated bundle against the readable files
 * byte for byte and both copies were equally wrong.
 *
 * ## Why this test is the right shape
 *
 * Asserting that the scaffold's source contains the string `schema_version: 2` would have passed
 * while the events array was missing, malformed, or absent on the branch where a plan has no
 * agents. So this RUNS the shipped bytes, in a temporary directory, over a real plan fixture,
 * and parses the result through the same `validateDemoSpecShape` the renderer uses. The two can
 * no longer disagree without this failing.
 *
 * It runs the bytes from `demoKitFiles()`, not the readable file on disk, because the bundle is
 * what ships. `demoKit.drift.test.ts` already proves the two are identical; this proves the one
 * that reaches a student is valid.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { demoKitFiles } from '../demoKit';
import { strippedKeys } from '../demoSpec/strippedKeys';
// The path constants live with the STORY, not with the bundle: `connectedDemoStory.ts` owns the
// repo layout the student receives, and `demoKit.ts` imports them from there rather than
// declaring a second copy.
import {
  DEMO_KIT_SCAFFOLD_PATH,
  DEMO_KIT_EVENTS_PATH,
  DEMO_KIT_SHAPE_PATH,
  DEMO_KIT_VERSION_PATH,
  DEMO_KIT_CONTRACT_PATH,
} from '../connectedDemoStory';
import { validateDemoSpecShape, DemoSpecSchema, type DemoSpec } from '../demoSpec/contract';
import { visualPlan } from '../demoVisual/visualPlan';
import { validateOperatingModel, type SpecEntitiesView } from '../demoShape/operatingModel';

/* eslint-disable @typescript-eslint/no-var-requires */
const PLAN = require('./fixtures/shiftfill-e2e-plan.json');

/** A data model in the shape STORY-000 writes: tables, each with typed fields. */
const DATA_MODEL = {
  tables: [
    {
      name: 'gap',
      purpose: 'one unfilled shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'office', type: 'text' },
        { name: 'shift', type: 'text' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        // A number with a stated ceiling, which is the only thing that earns a meter. The note
        // is the data model's own words, as a student writes them.
        { name: 'minutes_to_fill', type: 'number', note: 'target 30 minutes from detection' },
        { name: 'status', type: 'enum', note: 'open, offered, filled' },
        { name: 'urgent', type: 'boolean' },
      ],
    },
    {
      name: 'hygienist',
      purpose: 'a person who can take a shift',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'name', type: 'text' },
        { name: 'mobile', type: 'text' },
      ],
    },
    {
      name: 'offer_event',
      purpose: 'the activity log',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'gap_id', type: 'ref', note: 'gap' },
        { name: 'hygienist_id', type: 'ref', note: 'hygienist' },
        { name: 'occurred_at', type: 'timestamp' },
        { name: 'actor_kind', type: 'enum', note: 'agent, human' },
        { name: 'text', type: 'text' },
      ],
    },
  ],
};

/** Lay out a repo the scaffold can read, write the shipped scaffold into it, and run it. */
const FIXED_SHA = '4f3c21aa9b0e7d5612348899aabbccddeeff00112233445566778899aabbccdd';

function runScaffold(
  plan: unknown,
  dataModel: unknown = DATA_MODEL,
  sha = FIXED_SHA,
  /** What the agent wrote to `command-center/operating-model.json`, if anything. */
  statedShape?: unknown,
): { spec: unknown; stdout: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-kit-scaffold-'));
  try {
    fs.mkdirSync(path.join(root, '.colaberry'), { recursive: true });
    fs.mkdirSync(path.join(root, 'command-center'), { recursive: true });
    fs.mkdirSync(path.join(root, 'tools'), { recursive: true });

    fs.writeFileSync(path.join(root, '.colaberry/plan.json'), JSON.stringify(plan), 'utf8');
    fs.writeFileSync(
      path.join(root, '.colaberry/manifest.json'),
      JSON.stringify({
        plan_version: '3',
        // A fixed hash and a fixed sync time: the scaffold seeds its sample from these, so the
        // same plan gives the same demo. A clock read here would make this test flaky by design.
        plan_sha256: sha,
        generated_at: '2026-01-05T12:00:00Z',
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(root, 'command-center/data-model.json'),
      JSON.stringify(dataModel),
      'utf8',
    );
    if (statedShape !== undefined) {
      fs.writeFileSync(
        path.join(root, 'command-center/operating-model.json'),
        JSON.stringify(statedShape),
        'utf8',
      );
    }

    // THE SHIPPED BYTES, not the readable file. This is what a student receives.
    const scaffold = demoKitFiles().find((f) => f.path === DEMO_KIT_SCAFFOLD_PATH);
    expect(scaffold).toBeDefined();
    const scriptPath = path.join(root, 'tools/scaffold-demo-spec.mjs');
    fs.writeFileSync(scriptPath, scaffold!.content, 'utf8');
    /*
     * And the module it imports, beside it, because that is the only arrangement in which the
     * tool runs. Writing one without the other is how a student's repo gets a scaffold that
     * fails at its first line, so the harness reproduces the shipped layout rather than a
     * convenient one.
     */
    for (const [kitPath, file] of [
      [DEMO_KIT_EVENTS_PATH, 'scaffold-demo-events.mjs'],
      [DEMO_KIT_SHAPE_PATH, 'scaffold-shape-to-screens.mjs'],
      [DEMO_KIT_VERSION_PATH, 'scaffold-kit-version.mjs'],
    ] as const) {
      const mod = demoKitFiles().find((f) => f.path === kitPath);
      expect(mod).toBeDefined();
      fs.writeFileSync(path.join(root, 'tools', file), mod!.content, 'utf8');
    }

    const stdout = execFileSync(process.execPath, [scriptPath, '--repo', root], {
      encoding: 'utf8',
      cwd: root,
    });
    const spec = JSON.parse(fs.readFileSync(path.join(root, 'demo/demo-spec.json'), 'utf8'));
    return { spec, stdout };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('the shipped scaffold writes a spec the shipped renderer accepts', () => {
  let spec: unknown;
  let stdout = '';

  beforeAll(() => {
    const r = runScaffold(PLAN);
    spec = r.spec;
    stdout = r.stdout;
  });

  it('produces ZERO contract problems, which is the whole claim', () => {
    // Printed on failure rather than asserted as a count, so a regression names the fields.
    const problems = validateDemoSpecShape(spec);
    expect(problems).toEqual([]);
  });

  it('LOSES NOTHING to the parse, which is the test that was missing four times', () => {
    /*
     * The ratchet for the whole silent-stripping class. The scaffold is the producer that tripped
     * it four times (`app.accent`, `source`, `kit_version`, the agent roster) and it was tripping
     * it again the day this test was written: `agents`, `people`, `guardrails`, `systems` and
     * `coverage` were all being written here, all read by the engine, and none declared in the
     * contract, so two whole screens of every published demo were blank.
     *
     * None of the four was a hard defect to see. Each was visible in the stored JSON for weeks.
     * What was missing was anybody comparing the producer's output against what survived, which
     * is one line and is now this one. If a future scaffold gains a field, this fails in the same
     * run that adds it, which is the only moment the fix costs nothing.
     */
    const lost = strippedKeys(spec, DemoSpecSchema.parse(spec));
    expect(lost).toEqual([]);
  });

  it('writes the roster and the rules the engine draws, so neither screen is empty', () => {
    // Named explicitly rather than left to the check above, because "nothing was stripped" also
    // passes when the scaffold writes nothing at all.
    const s = spec as Record<string, unknown>;
    for (const key of ['agents', 'people', 'guardrails', 'systems', 'coverage']) {
      expect([key, Array.isArray(s[key])]).toEqual([key, true]);
    }
    expect((s.agents as unknown[]).length).toBeGreaterThan(0);
  });

  it('is at schema_version 2, the only version the renderer accepts', () => {
    expect((spec as { schema_version: number }).schema_version).toBe(2);
    // And the renderer's own parse succeeds, which is a stronger statement than the shape check
    // because it is the exact call `demoRender.ts` makes.
    expect(() => DemoSpecSchema.parse(spec)).not.toThrow();
  });

  it('carries an action per story, and keeps each one traceable back to it', () => {
    /*
     * This asserted `work_id` equalled the story id, which was the defect rather than the
     * contract: `work_id` names the piece of WORK an action was taken on, and the timeline looks
     * it up among the rows to label a lane. A story id matches no row, so every lane on the
     * first real demo was headed by a code.
     *
     * Traceability back to the plan did not go anywhere; it moved to the two fields that are
     * about the plan. Both are asserted here so a later change cannot drop them quietly.
     */
    const parsed = DemoSpecSchema.parse(spec);
    const stories = (PLAN.stories as Array<{ id: string }>).filter((s) => s && s.id);
    expect(stories.length).toBeGreaterThan(3);
    // One action per story, plus the releases a person granted, so never fewer than the stories.
    expect(parsed.events.length).toBeGreaterThanOrEqual(stories.length);
    for (const s of stories) {
      const mine = parsed.events.filter((e) => e.event_id.startsWith(`${s.id}-`));
      expect({ story: s.id, actions: mine.filter((e) => e.event_id === `${s.id}-E1`).length })
        .toEqual({ story: s.id, actions: 1 });
      expect(mine.every((e) => e.evidence_refs.includes(`${s.id}/acceptance`))).toBe(true);
    }
    // And no event is still labelled with a story id as its work.
    const storyIds = new Set(stories.map((s) => s.id));
    expect(parsed.events.filter((e) => storyIds.has(e.work_id))).toEqual([]);
  });

  it('shows at least one action that did NOT succeed, which is the point of a trust demo', () => {
    /*
     * A timeline where everything succeeded teaches a viewer that the system always works. The
     * scaffold fails every third action and reverts every fifth for exactly that reason, so this
     * asserts the spread rather than the happy path.
     */
    const parsed = DemoSpecSchema.parse(spec);
    const statuses = new Set(parsed.events.map((e) => e.status));
    expect(statuses.size).toBeGreaterThan(1);
    expect([...statuses].some((s) => s === 'failed' || s === 'reverted')).toBe(true);
    // And something did succeed, so the demo is not uniformly broken either.
    expect(statuses.has('succeeded')).toBe(true);
  });

  it('never claims a verified identity or a production environment', () => {
    const parsed = DemoSpecSchema.parse(spec);
    expect(parsed.environment).toBe('demo');
    for (const e of parsed.events) {
      // A demo can verify no identity, so it must say so rather than implying a guarantee.
      expect(e.actor.verified).toBe(false);
      expect(e.environment).toBe('demo');
      // Accountability is never ambiguous: required even when the actor is a human.
      expect(e.human_owner_id.length).toBeGreaterThan(0);
    }
  });

  it('a reverted action names where to recover, and an irreversible one is not called reversible', () => {
    const parsed = DemoSpecSchema.parse(spec);
    const reverted = parsed.events.filter((e) => e.status === 'reverted');
    expect(reverted.length).toBeGreaterThan(0);
    for (const e of reverted) {
      expect(e.recovery_ref).not.toBeNull();
      expect(e.reversible).toBe(false);
    }
  });

  it('is DETERMINISTIC: the same plan and hash give byte-identical output', () => {
    // The kit's own promise, and the reason the sample is seeded from the plan hash: a reviewer
    // can tell "the plan changed" from "the dice changed".
    const a = JSON.stringify(runScaffold(PLAN).spec);
    const b = JSON.stringify(runScaffold(PLAN).spec);
    expect(a).toBe(b);
  });

  it('reports the event count to the builder, so a missing timeline is visible', () => {
    expect(stdout).toMatch(/\d+ timeline events/);
  });

  it('still produces a valid spec for a plan that declares NO agents', () => {
    /*
     * The branch an `events` array built from agents would break on. A plan with no agents must
     * still name an actor, because something performed the action; the scaffold names the
     * system. Without this case the happy path would be the only one covered, and the system
     * actor is the arm a student with a human-only plan actually hits.
     */
    const agentless = { ...PLAN, agents: [] };
    const { spec: s } = runScaffold(agentless);
    expect(validateDemoSpecShape(s)).toEqual([]);
    const parsed = DemoSpecSchema.parse(s);
    expect(parsed.events.length).toBeGreaterThan(0);
    expect(parsed.events.every((e) => e.actor.type === 'system')).toBe(true);
  });

  it('and for a plan with no stories, where an EMPTY timeline is the honest answer', () => {
    // Valid and empty, which the contract document says explicitly. The distinction that matters
    // is between an empty array (this build performs no actions yet) and a missing key.
    const storyless = { ...PLAN, stories: [] };
    const { spec: s } = runScaffold(storyless);
    expect(validateDemoSpecShape(s)).toEqual([]);
    expect(DemoSpecSchema.parse(s).events).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(s as object, 'events')).toBe(true);
  });
});

describe('the contract document the student reads matches the contract the code enforces', () => {
  const doc = (): string => {
    const f = demoKitFiles().find((x) => x.path === DEMO_KIT_CONTRACT_PATH);
    expect(f).toBeDefined();
    return f!.content;
  };

  it('documents version 2, and does not still document version 1', () => {
    const d = doc();
    // Scoped to the top-level key table row, because "1" appears all over a document like this.
    const row = d.split('\n').find((l) => l.startsWith('| `schema_version` |'));
    expect(row).toBeDefined();
    expect(row as string).toContain('`2`');
    expect(row as string).not.toMatch(/\| `1`\./);
  });

  it('documents the events array and every required event field', () => {
    const d = doc();
    expect(d).toContain('## Events');
    for (const field of [
      'event_id', 'occurred_at', 'work_id', 'trace_id', 'parent_event_id', 'actor',
      'human_owner_id', 'action', 'status', 'risk_level', 'autonomy_tier', 'reason_summary',
      'evidence_refs', 'policy_refs', 'approval', 'side_effects', 'reversible', 'recovery_ref',
      'environment',
    ]) {
      expect(d).toContain(`\`${field}\``);
    }
  });

  it('and that field list is the contract\'s own, not a copy that can drift', () => {
    /*
     * The list above is pinned to the schema rather than maintained by hand. If a field is added
     * to `DemoEventSchema` and not to the document, this fails and names it.
     */
    const shape = Object.keys(DemoSpecSchema.shape.events.element.shape);
    const d = doc();
    const undocumented = shape.filter((k) => !d.includes(`\`${k}\``));
    expect(undocumented).toEqual([]);
  });

  it('says plainly that production is not a permitted environment', () => {
    expect(doc()).toContain('`production` is not a permitted value');
  });
});

/**
 * ShiftFill v12 (2026-11-23): the scaffold gave every record an id like "G-101", which the
 * contract it ships beside forbids, and showed Dana as "Hygienist": it took the LAST role in
 * `derived.roles` (["Dana", "hygienist"]) though 16 of 17 stories were told as Dana's.
 */
describe('the scaffold follows its own contract and picks the right person (v12)', () => {
  const V12 = {
    ...PLAN,
    derived: { ...(PLAN.derived || {}), roles: ['Dana', 'hygienist'] },
    stories: PLAN.stories.map((s: { narrative: string }, i: number) => ({
      ...s,
      narrative: i === 0 ? 'As a hygienist, I want offers by text, so that I never need an app.' : `As Dana, ${s.narrative.replace(/^As an? [^,]+,\s*/, '')}`,
    })),
  };
  let spec: { entities: Record<string, { rows: Array<{ id: string }> }>; app: { persona: { name: string; role: string } }; people: Array<{ role: string; screen?: string }> };
  beforeAll(() => { spec = runScaffold(V12).spec as typeof spec; });

  it('writes every record id as lower-case letters and digits, as the contract says', () => {
    const ids = Object.values(spec.entities).flatMap((e) => e.rows.map((r) => r.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !/^[a-z0-9]+$/.test(id))).toEqual([]);
  });

  it('shows the person whose stories these are, never the minority role', () => {
    expect(spec.app.persona.role).not.toBe('Hygienist');
    expect(spec.app.persona.role).toBe('Operator');
    // Dana's own stories count now that "As Dana," (no article) is read as narration; the
    // fixture's data model has no approval queue, so no one is given the approvals screen.
    const dana = spec.people.find((p) => p.role === 'Dana') as { decides: string[] } | undefined;
    expect(dana?.decides.length).toBeGreaterThan(0);
  });

  it('keeps a real job title when the most-narrated role is one', () => {
    const titled = { ...V12, derived: { ...V12.derived, roles: ['hygienist', 'operations manager'] }, stories: PLAN.stories.map((s: object) => ({ ...s, narrative: 'As an operations manager, I want x, so that y.' })) };
    expect((runScaffold(titled).spec as typeof spec).app.persona.role).toBe('Operations manager');
  });
});

/**
 * ShiftFill v13 (2026-11-24): the scaffold's sample rows broke the plan's own guardrail. Agency
 * messages read `review: pending` with a `sent_at`; an offer read `response: held` with a send
 * and a reply; a `rejected` message had been sent; a reply came a day before its send. The
 * STORY-900 Trust line is "no sample row breaks a guardrail", so the scaffold must not start a
 * student off breaking one. The tables below are v13's own data model, cut to these fields.
 */
describe('sample rows never claim what their own state denies (v13)', () => {
  const V13_MODEL = {
    tables: [
      { name: 'gap', purpose: 'one unfilled shift', fields: [{ name: 'id', type: 'id' }, { name: 'status', type: 'enum', note: 'open | offering | filled' }] },
      { name: 'temp_agency', purpose: 'an agency we may message', fields: [{ name: 'id', type: 'id' }, { name: 'name', type: 'text' }] },
      {
        name: 'agency_message', purpose: 'a message to a temp agency, held for Dana', fields: [
          { name: 'id', type: 'id' }, { name: 'gap_id', type: 'ref', note: 'gap' }, { name: 'temp_agency_id', type: 'ref', note: 'temp_agency' },
          { name: 'review', type: 'enum', note: 'pending | approved | rejected' }, { name: 'decided_by', type: 'text' }, { name: 'sent_at', type: 'timestamp' },
        ],
      },
      {
        name: 'shift_offer', purpose: 'one text offering a shift', fields: [
          { name: 'id', type: 'id' }, { name: 'gap_id', type: 'ref', note: 'gap' }, { name: 'sent_at', type: 'timestamp' },
          { name: 'response', type: 'enum', note: 'held | waiting | yes | no | no_reply' }, { name: 'responded_at', type: 'timestamp' },
        ],
      },
    ],
  };
  type Row = Record<string, unknown>;
  let rows: Record<string, Row[]>;
  beforeAll(() => {
    const spec = runScaffold(PLAN, V13_MODEL).spec as { entities: Record<string, { rows: Row[] }> };
    rows = Object.fromEntries(Object.entries(spec.entities).map(([k, e]) => [k, e.rows]));
  });
  const minutes = (v: unknown): number => {
    const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2}) (AM|PM)$/.exec(String(v));
    if (!m) throw new Error(`not a sample time: ${String(v)}`);
    return ((('JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3) * 31 + Number(m[2])) * 24 + (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0)) * 60 + Number(m[4]);
  };

  it('has every state on both tables, so the rules below are actually exercised', () => {
    expect(new Set(rows.agency_message.map((r) => r.review))).toEqual(new Set(['pending', 'approved', 'rejected']));
    expect(new Set(rows.shift_offer.map((r) => r.response))).toEqual(new Set(['held', 'waiting', 'yes', 'no', 'no_reply']));
  });

  it('never sends an agency message still pending, or one Dana rejected', () => {
    for (const r of rows.agency_message.filter((x) => x.review !== 'approved')) expect(r.sent_at).toBeNull();
    expect(rows.agency_message.filter((x) => x.review === 'pending').every((r) => r.decided_by === null)).toBe(true);
  });

  it('a held offer was neither sent nor answered; a sent offer awaiting a reply keeps its send', () => {
    for (const r of rows.shift_offer.filter((x) => x.response === 'held')) { expect(r.sent_at).toBeNull(); expect(r.responded_at).toBeNull(); }
    for (const r of rows.shift_offer.filter((x) => x.response === 'waiting' || x.response === 'no_reply')) { expect(r.responded_at).toBeNull(); expect(r.sent_at).not.toBeNull(); }
  });

  it('never has a reply before the offer it answers, across many seeds', () => {
    // One seed may simply never draw a reversed pair; twelve fixed seeds do (v13's own did).
    let pairs = 0;
    for (let s = 0; s < 12; s++) {
      const sha = `${s.toString(16).padStart(2, '0')}${FIXED_SHA.slice(2)}`;
      const spec = runScaffold(PLAN, V13_MODEL, sha).spec as { entities: Record<string, { rows: Row[] }> };
      for (const r of spec.entities.shift_offer.rows.filter((x) => x.sent_at && x.responded_at)) {
        pairs += 1;
        expect(minutes(r.responded_at)).toBeGreaterThanOrEqual(minutes(r.sent_at));
      }
    }
    expect(pairs).toBeGreaterThan(5);
  });

  it('prints no "undefined" anywhere', () => {
    expect(JSON.stringify(rows)).not.toContain('undefined');
  });
});

/**
 * THE GENERATOR AND THE RULES, MEASURED AGAINST EACH OTHER.
 *
 * Everything above asks whether the spec is VALID. Valid is not the same as drawable: the first
 * demo to reach a real reviewer was valid, and its timeline could not label a single lane, its
 * path of steps was refused for want of a causal chain, and every number on its home screen was
 * a bare number with nothing to measure it against.
 *
 * Each of those is a disagreement between the two halves of this feature, and each was invisible
 * to both halves' own tests: `visualPlan.test.ts` proves the rules decide correctly from hand
 * written fixtures, and the tests above prove the generator emits a valid file. Neither asks
 * whether what the generator emits is what the rules can use. This does, by running the shipped
 * scaffold and planning its output.
 */
describe('what the shipped scaffold produces is something the engine can draw', () => {
  let spec: DemoSpec;
  let plan: ReturnType<typeof visualPlan>;

  beforeAll(() => {
    spec = DemoSpecSchema.parse(runScaffold(PLAN).spec);
    plan = visualPlan(spec);
  });

  const blocksOf = (screen: string): ReturnType<typeof visualPlan>['screens'][number] =>
    plan.screens.find((s) => s.screen === screen)!;

  it('every work_id names a row that exists, with no invented prefix', () => {
    /*
     * The `gap-lark` defect, asserted from the generator's side. The engine now splits such an
     * id on its first hyphen to recover the row, and that repair must never be the thing keeping
     * a lane labelled: it exists for specs an agent already wrote.
     */
    const ids = new Set(
      Object.values(spec.entities as Record<string, { rows: Array<{ id: string }> }>)
        .flatMap((e) => e.rows.map((r) => String(r.id))),
    );
    expect(ids.size).toBeGreaterThan(5);
    for (const e of spec.events) {
      expect({ work_id: e.work_id, isARow: ids.has(e.work_id) })
        .toEqual({ work_id: e.work_id, isARow: true });
    }
  });

  it('finds the work the demo is about, and draws its lanes from the rows', () => {
    expect(plan.primaryWorkEntity).toBe('gap');
    const timeline = blocksOf('today').blocks.find((b) => b.kind === 'timeline');
    expect(timeline).toBeDefined();
    expect(timeline!.entity).toBe('gap');
    // The same-type pair, which is the shift's own span. `work_id`/`occurred_at` here would mean
    // the rows could not be placed and the events had to stand in.
    expect(timeline!.fields).toEqual(['starts_at', 'ends_at']);
    expect(timeline!.items.length).toBeGreaterThanOrEqual(2);
  });

  it('gives every lane a span that runs forwards and a label of its own', () => {
    /*
     * Two defects a reviewer saw in the same picture. The first generated shift ran from 9:00 AM
     * to 8:00 AM, because each time field drew its value independently and the engine drew
     * exactly that: a bar whose end is to the left of its start. And every row's text field read
     * "Sample office", so six lanes carried one label.
     */
    const gap = (spec.entities as Record<string, {
      rows: Array<Record<string, unknown>>;
    }>).gap;
    /*
     * The DAY counts, not only the clock. The first version of this compared clock times alone
     * and called "Jan 4, 11:00 PM" to "Jan 5, 2:00 AM" backwards, which is a correctly ordered
     * overnight span. A test that fails on right answers gets loosened until it checks nothing.
     */
    const minutes = (v: unknown): number | null => {
      const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2}) (AM|PM)$/.exec(String(v ?? ''));
      if (!m) return null;
      const day = ('JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3) * 31 + Number(m[2]);
      return (day * 24 + (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0)) * 60 + Number(m[4]);
    };
    let spans = 0;
    for (const r of gap.rows) {
      const a = minutes(r.starts_at);
      const z = minutes(r.ends_at);
      if (a === null || z === null) continue;
      spans += 1;
      expect({ id: r.id, forwards: z >= a }).toEqual({ id: r.id, forwards: true });
    }
    expect(spans).toBeGreaterThan(1);
    const labels = new Set(gap.rows.map((r) => String(r.office)));
    expect(labels.size).toBeGreaterThan(1);
  });

  it('draws the path a piece of work took, which needs a real causal chain', () => {
    const steps = plan.screens.flatMap((s) => s.blocks).find((b) => b.kind === 'step_path');
    expect(steps).toBeDefined();
    // And the chain is in the DATA, not only in the plan: at least one event names a parent that
    // belongs to the same work item.
    const byId = new Map(spec.events.map((e) => [e.event_id, e]));
    const linked = spec.events.filter((e) => {
      const parent = e.parent_event_id ? byId.get(e.parent_event_id) : null;
      return parent && parent.work_id === e.work_id;
    });
    expect(linked.length).toBeGreaterThan(0);
  });

  it('shows a person acting, not only agents', () => {
    // The demo's whole claim is that a person is in the loop. A timeline of agents alone says
    // the opposite, and the roster screen's actor summary is where a reviewer looks for it.
    const actors = plan.screens.flatMap((s) => s.blocks).concat(plan.global)
      .find((b) => b.kind === 'actor_summary');
    expect(actors).toBeDefined();
    const types = new Set(spec.events.map((e) => e.actor.type));
    expect(types.has('human')).toBe(true);
    expect(types.has('agent')).toBe(true);
    // Autonomy comes from the plan: the human release is A0, and no agent is shown at it.
    for (const e of spec.events) {
      expect(e.autonomy_tier === 'A0').toBe(e.actor.type === 'human');
    }
  });

  it('measures a number against the limit its data model stated, and shows one over it', () => {
    const bar = blocksOf('today').blocks.find((b) => b.kind === 'target_bar');
    expect(bar).toBeDefined();
    expect(bar!.fields).toContain('minutes_to_fill');
    const gap = (spec.entities as Record<string, {
      fields: Array<{ key: string; type: string; max?: number; unit?: string }>;
      rows: Array<Record<string, unknown>>;
    }>).gap;
    const field = gap.fields.find((f) => f.key === 'minutes_to_fill')!;
    // The ceiling is the note's, not this tool's. 30 is what the data model above says.
    expect(field.type).toBe('meter');
    expect(field.max).toBe(30);
    expect(field.unit).toBe('minutes');
    // And the sample has something to say: a meter where every row sits at a tenth of its limit
    // is a row of empty bars.
    expect(gap.rows.some((r) => Number(r.minutes_to_fill) > 30)).toBe(true);
  });

  it('declares a waiting period when the data model names a deadline, and not otherwise', () => {
    /*
     * Held to the same standard as the meter ceilings: the window comes from the student's own
     * field names or it does not exist. A deadline nobody agreed to is worse than no line.
     */
    const table = (extra: Array<Record<string, string>>) => ({
      tables: [{
        name: 'offer',
        fields: [
          { name: 'id', type: 'id' },
          { name: 'sent_at', type: 'timestamp' },
          ...extra,
        ],
      }],
    });
    const withDue = DemoSpecSchema.parse(runScaffold(PLAN, table([{ name: 'reply_due', type: 'timestamp' }])).spec);
    const offer = (withDue.entities as Record<string, { window?: { from: string; to: string } }>).offer;
    expect(offer.window).toEqual({ from: 'sent_at', to: 'reply_due', label: 'reply due' });

    // The other direction: two timestamps and no deadline among them declares nothing.
    const plain = DemoSpecSchema.parse(runScaffold(PLAN, table([{ name: 'closed_at2', type: 'timestamp' }])).spec);
    expect((plain.entities as Record<string, { window?: unknown }>).offer.window).toBeUndefined();
  });

  it('invents no target for a number whose data model states none', () => {
    // The other direction, and the one that keeps the rule honest: `urgent` and the plain text
    // fields get nothing, and a number with no stated ceiling stays a number.
    const model = {
      tables: [{
        name: 'task',
        fields: [
          { name: 'id', type: 'id' },
          { name: 'name', type: 'text' },
          { name: 'minutes_spent', type: 'number', note: 'how long it took' },
        ],
      }],
    };
    const bare = DemoSpecSchema.parse(runScaffold(PLAN, model).spec);
    const fields = (bare.entities as Record<string, {
      fields: Array<{ key: string; type: string; max?: number }>;
    }>).task.fields;
    const minutes = fields.find((f) => f.key === 'minutes_spent')!;
    expect(minutes.type).toBe('number');
    expect(minutes.max).toBeUndefined();
  });
});

/*
 * THE SHAPE OF THE APP, END TO END THROUGH THE SHIPPED BYTES.
 *
 * The defect: every demo this tool wrote opened on a Today page of tiles with a table per table,
 * in groups named Work, Records and System, whatever business it was for. Ali saw two demos and
 * could not tell them apart, which is correct, because they were the same app with different
 * nouns.
 *
 * These assertions are deliberately about WHAT A PERSON OPENS FIRST, because that is the one
 * decision that makes two demos two products. They run the shipped scaffold rather than calling
 * `shapeToScreens` directly: the unit tests already prove the map, and what was missing was
 * proof that the tool a student runs actually uses it.
 */
const COVERAGE_CLAIM = {
  kind: 'coverage',
  why: 'Unfilled shifts are demand sitting on a clock, and only a person can cover one.',
  evidence: [
    { entity: 'gap', field: 'starts_at' },
    { entity: 'gap', field: 'office' },
    { entity: 'hygienist', field: 'name' },
  ],
};

const withClaim = (claim: unknown) => ({ ...(PLAN as object), operating_model: claim });

/**
 * The spec, with the two optional maps this block is entirely about narrowed once.
 *
 * `nav` and `screens` are optional in the contract, because a spec may be all timeline. Narrowing
 * them at every assertion buried the point of each test in casts, so it happens here, and what
 * each test then reads is the one thing it is about: what a person opens first.
 */
interface ShapeView {
  lead: string;
  leadType: string;
  group: string;
  navScreens: string[];
  claim: DemoSpec['app']['operating_model'];
}

/*
 * `nav` and `screens` are `z.unknown()` in the contract on purpose: the engine owns what a screen
 * may be, and the Zod schema deliberately does not duplicate it. So the shapes this test reads
 * are declared here, where they are read, rather than loosened in the contract.
 */
interface NavGroupView { group: string; items: Array<{ screen: string }> }

function shapeOf(spec: unknown): ShapeView {
  const parsed = DemoSpecSchema.parse(spec);
  const nav = (parsed.nav || []) as NavGroupView[];
  const screens = (parsed.screens || {}) as Record<string, { type: string }>;
  expect(nav.length).toBeGreaterThan(0);
  const lead = nav[0].items[0].screen;
  expect(screens[lead]).toBeDefined();
  return {
    lead,
    leadType: screens[lead].type,
    group: nav[0].group,
    navScreens: nav.flatMap((g) => g.items).map((i) => i.screen),
    claim: parsed.app.operating_model,
  };
}

describe('the shipped scaffold shapes the app around how the business runs', () => {
  it('leads a coverage business with the calendar, not with Today', () => {
    const { spec, stdout } = runScaffold(withClaim(COVERAGE_CLAIM));
    const view = shapeOf(spec);
    expect(view.leadType).toBe('schedule');
    expect(view.group).toBe('Coverage');
    // Today is still THERE, it just stopped answering first for every business alike.
    expect(view.navScreens).toContain('today');
    expect(stdout).toContain('leading with');
  });

  it('still produces ZERO contract problems once the shape is applied', () => {
    // The claim is additive, so the shaped spec has to pass the same renderer check as any other.
    expect(validateDemoSpecShape(runScaffold(withClaim(COVERAGE_CLAIM)).spec)).toEqual([]);
  });

  it('carries the claim it was shaped from, and the platform validator accepts it', () => {
    const { spec } = runScaffold(withClaim(COVERAGE_CLAIM));
    expect(shapeOf(spec).claim).toEqual(COVERAGE_CLAIM);
    /*
     * And it passes the AUTHORITATIVE gate, not just the resolution check the scaffold does
     * locally. The scaffold resolves evidence against the data model; `operatingModel.ts` owns
     * which field kinds each model requires. A spec that satisfied one and failed the other
     * would be a demo that renders in the student's repo and is refused on publish.
     */
    const parsed = DemoSpecSchema.parse(spec);
    const problems = validateOperatingModel(
      parsed.app.operating_model,
      (parsed.entities || {}) as SpecEntitiesView,
    );
    expect(problems).toEqual([]);
  });

  it('leads with Today when the plan states no shape, and SAYS it was a default', () => {
    const { spec, stdout } = runScaffold(PLAN);
    const view = shapeOf(spec);
    expect(view.lead).toBe('today');
    expect(view.claim).toBeUndefined();
    expect(stdout).toContain('shape: NOT applied');
    expect(stdout).toContain('the plan does not state one');
  });

  /*
   * A proposer may CHOOSE the shape. It may not INVENT one. Both halves are tested, because a
   * claim accepted on its own word is how a demo ends up shaped like a calendar with nothing on
   * a clock.
   */
  it('refuses a claim whose evidence names a field the data model does not have', () => {
    const { spec, stdout } = runScaffold(withClaim({
      ...COVERAGE_CLAIM,
      evidence: [{ entity: 'gap', field: 'promised_at' }],
    }));
    const view = shapeOf(spec);
    expect(view.lead).toBe('today');
    expect(view.claim).toBeUndefined();
    expect(stdout).toContain('gap.promised_at');
  });

  it('refuses a kind the engine has never heard of, and names the ones it knows', () => {
    const { spec, stdout } = runScaffold(withClaim({ ...COVERAGE_CLAIM, kind: 'kanban' }));
    expect(shapeOf(spec).lead).toBe('today');
    expect(stdout).toContain('"kanban" is not one of');
    expect(stdout).toContain('coverage');
  });

  it('shapes two different businesses into two different first screens', () => {
    /*
     * The whole point in one assertion. The same tool, two stated operating models, and the two
     * demos no longer open on the same screen.
     *
     * The data model is the one difference that has to be real: a pipeline is claimed on a staged
     * field, so the work table carries stages instead of a clock. Everything else about the repo
     * is held identical, so the difference in the output can only have come from the claim.
     */
    const staged = {
      tables: DATA_MODEL.tables.map((t) => (t.name !== 'gap' ? t : {
        name: 'gap',
        purpose: 'one application moving through underwriting',
        fields: [
          { name: 'id', type: 'id' },
          { name: 'applicant', type: 'text' },
          { name: 'amount', type: 'number' },
          { name: 'status', type: 'enum', note: 'received, underwriting, approved, funded' },
        ],
      })),
    };
    const coverage = shapeOf(runScaffold(withClaim(COVERAGE_CLAIM)).spec);
    const pipeline = shapeOf(runScaffold(withClaim({
      kind: 'pipeline',
      why: 'An application is only ever in one stage, and the question is where it is stuck.',
      evidence: [{ entity: 'gap', field: 'status' }],
    }), staged).spec);

    expect(coverage.leadType).toBe('schedule');
    expect(pipeline.leadType).toBe('board');
    expect(coverage.group).not.toBe(pipeline.group);
  });
});

/*
 * A DATA MODEL THAT CAN SEE THE DIFFERENCE.
 *
 * Three mutations survived against the plain fixture, and all three survived for the same reason:
 * the fixture could not tell the answers apart.
 *
 *  - Nothing in it was a "work" table, because `work` needs a table whose `derived_from` matches
 *    a story's `fulfills`, so a mutation that dropped the work flag changed nothing.
 *  - Its work table was also its FIRST table, so planning the lead screen from the first entity
 *    instead of from the work entity produced the same screen. That is the exact bug class that
 *    already drew a timeline of offices instead of shifts.
 *  - It had only one work table, so nothing could be observed about where the others go.
 *
 * So the people are declared FIRST and are deliberately not the work, the gap outscores the
 * request so `work[0]` is not a coin toss, and there are two work tables instead of one.
 */
const WORK_MODEL = {
  tables: [
    {
      name: 'hygienist',
      purpose: 'a person who can take a shift',
      derived_from: ['REQ-009'],
      fields: [
        { name: 'id', type: 'id' },
        { name: 'name', type: 'text' },
        { name: 'mobile', type: 'text' },
      ],
    },
    {
      name: 'gap',
      purpose: 'one unfilled shift',
      derived_from: ['REQ-001', 'REQ-002'],
      fields: [
        { name: 'id', type: 'id' },
        { name: 'office', type: 'text' },
        { name: 'starts_at', type: 'timestamp' },
        { name: 'ends_at', type: 'timestamp' },
        { name: 'status', type: 'enum', note: 'open, offered, filled' },
      ],
    },
    {
      name: 'shift_request',
      purpose: 'a hygienist asking for a shift',
      derived_from: ['REQ-003'],
      fields: [
        { name: 'id', type: 'id' },
        { name: 'gap_id', type: 'ref', note: 'gap' },
        { name: 'status', type: 'enum', note: 'requested, granted, refused' },
      ],
    },
    {
      name: 'offer_event',
      purpose: 'the activity log',
      fields: [
        { name: 'id', type: 'id' },
        { name: 'gap_id', type: 'ref', note: 'gap' },
        { name: 'occurred_at', type: 'timestamp' },
        { name: 'actor_kind', type: 'enum', note: 'agent, human' },
        { name: 'text', type: 'text' },
      ],
    },
  ],
};

describe('the shaped demo is about the right record, and keeps the screens the scaffold built', () => {
  /** The shaped spec, with the maps this block reads narrowed the same way `shapeOf` does. */
  function shapedParts() {
    const parsed = DemoSpecSchema.parse(runScaffold(withClaim(COVERAGE_CLAIM), WORK_MODEL).spec);
    const nav = (parsed.nav || []) as NavGroupView[];
    const screens = (parsed.screens || {}) as Record<string, { type: string; entity?: string; from?: string[] }>;
    return { nav, screens, lead: nav[0].items[0].screen };
  }

  it('builds the lead screen from the WORK record, not from whichever table came first', () => {
    const { screens, lead } = shapedParts();
    // `hygienist` is declared first on purpose. A lead screen about people would be a calendar
    // with nothing on it, which is what planning from the wrong entity looks like.
    expect(screens[lead].type).toBe('schedule');
    expect(screens[lead].entity).toBe('gap');
  });

  it('keeps the other work beside the lead instead of filing it under records', () => {
    const { nav } = shapedParts();
    const leadGroup = nav[0].items.map((i) => i.screen);
    const records = nav.find((g) => g.group === 'Records');
    // The request IS the work; a reference table is not. Dropping it into Records buries the
    // second thing a person in this business does.
    expect(leadGroup).toContain('shift-requests');
    expect(records ? records.items.map((i) => i.screen) : []).not.toContain('shift-requests');
    // And the people, who are not the work, are under the records.
    expect(records ? records.items.map((i) => i.screen) : []).toContain('hygienists');
  });

  it('reuses the list screens the scaffold already built, with their story trail intact', () => {
    const { screens } = shapedParts();
    /*
     * The shape map can build its own `<entity>-list` screens, and must not here: the scaffold's
     * lists carry `from` and `release`, which is how `coverage` traces each story to the screen
     * that shows it. A second set beside them is two screens per table and a trail pointing at
     * the wrong one.
     */
    expect(Object.keys(screens).filter((k) => k.endsWith('-list'))).toEqual([]);
    expect(screens.gaps).toBeDefined();
    expect(screens.gaps.entity).toBe('gap');
    expect((screens.gaps.from || []).length).toBeGreaterThan(0);
  });

  it('points every navigation item at a screen that exists', () => {
    // Cheap, and it would have caught any of the three shapes above pointing at a stale id.
    const { nav, screens } = shapedParts();
    for (const group of nav) {
      for (const item of group.items) {
        expect({ screen: item.screen, exists: !!screens[item.screen] })
          .toEqual({ screen: item.screen, exists: true });
      }
    }
  });
});

/*
 * THE CLAIM CAN COME FROM THE AGENT, NOT ONLY FROM THE PLAN.
 *
 * Why this second source exists at all: `.colaberry/plan.json` is the PLATFORM's file. The moment
 * a repo's copy stops matching what was last written there, the plan sync treats it as edited and
 * never updates it again. So an agent that stated the shape by editing the plan would buy one
 * shaped demo at the cost of every later plan change. The claim gets its own file instead, beside
 * the data model it is made of.
 */
describe('the shape may be stated by the agent that builds the demo', () => {
  it('shapes the demo from command-center/operating-model.json when the plan says nothing', () => {
    const { spec, stdout } = runScaffold(PLAN, DATA_MODEL, FIXED_SHA, COVERAGE_CLAIM);
    const view = shapeOf(spec);
    expect(view.leadType).toBe('schedule');
    expect(view.claim).toEqual(COVERAGE_CLAIM);
    expect(stdout).toContain('leading with');
  });

  it('holds that file to the SAME proof as the plan: a bad citation is refused', () => {
    // The file is agent-written, so it is the least trusted of the two sources, not the most.
    const { spec, stdout } = runScaffold(PLAN, DATA_MODEL, FIXED_SHA, {
      ...COVERAGE_CLAIM,
      evidence: [{ entity: 'gap', field: 'invented_at' }],
    });
    expect(shapeOf(spec).lead).toBe('today');
    expect(shapeOf(spec).claim).toBeUndefined();
    expect(stdout).toContain('gap.invented_at');
  });

  it('lets the plan win when both state a shape', () => {
    /*
     * Precedence matters and must not be an accident: the platform's claim is the one that went
     * through the platform's own validation, so a stale file in a repo cannot quietly override it.
     */
    const { spec } = runScaffold(
      withClaim(COVERAGE_CLAIM),
      DATA_MODEL,
      FIXED_SHA,
      { kind: 'catalog', why: 'A stale file from an earlier run.', evidence: [{ entity: 'gap', field: 'status' }] },
    );
    expect(shapeOf(spec).claim).toEqual(COVERAGE_CLAIM);
  });

  it('ignores an empty or malformed file instead of failing the build', () => {
    for (const junk of [null, 42, 'coverage', {}, { kind: 'coverage' }]) {
      const { spec, stdout } = runScaffold(PLAN, DATA_MODEL, FIXED_SHA, junk);
      expect(shapeOf(spec).lead).toBe('today');
      expect(stdout).toContain('shape: NOT applied');
    }
  });
});

/*
 * WHICH ENGINE DREW THIS DEMO.
 *
 * Answering "do these demos predate the shape work" meant comparing artifact upload times
 * against merge times, by hand, which is archaeology rather than a query, and every future
 * engine improvement would ask it again.
 *
 * The assertion that earns its place here is the THIRD one. `DemoSpecSchema.source` is a closed
 * object and `persistConnectedDemoSpec` stores the PARSED spec, so an undeclared key would
 * survive in the student's file and vanish from the published one. The local copy would have
 * looked correct, which is the worst way for a field to go missing.
 */
describe('the spec records the engine that drew it', () => {
  it('carries a kit version', () => {
    const parsed = DemoSpecSchema.parse(runScaffold(PLAN).spec);
    expect(parsed.source!.kit_version).toMatch(/^[0-9a-f]{12}$/);
  });

  it('SURVIVES the parse that writes the row, not just the file on disk', () => {
    const raw = runScaffold(PLAN).spec as { source: { kit_version?: string } };
    const parsed = DemoSpecSchema.parse(raw);
    expect(parsed.source!.kit_version).toBe(raw.source.kit_version);
  });

  it('is the same value for the same kit, so it names an engine and not a run', () => {
    const a = DemoSpecSchema.parse(runScaffold(PLAN).spec).source!.kit_version;
    const b = DemoSpecSchema.parse(runScaffold(PLAN).spec).source!.kit_version;
    expect(a).toBe(b);
  });

  it('is the value the shipped kit file states, not one computed twice', () => {
    // Two derivations of one hash would be a hash that can disagree with itself.
    const shipped = demoKitFiles().find((f) => f.path === DEMO_KIT_VERSION_PATH)!.content;
    const stated = /KIT_VERSION = '([0-9a-f]{12})'/.exec(shipped)![1];
    expect(DemoSpecSchema.parse(runScaffold(PLAN).spec).source!.kit_version).toBe(stated);
  });

  it('does not hash itself, which is what makes the value well defined', () => {
    // A version file inside its own hash is a fixed point to solve rather than a value to
    // compute. The guard is that the emitted file names a hash it does not contribute to.
    const shipped = demoKitFiles().find((f) => f.path === DEMO_KIT_VERSION_PATH)!.content;
    expect(shipped).toContain('KIT_VERSION');
    expect(shipped.match(/[0-9a-f]{12}/g) || []).toHaveLength(1);
  });
});
