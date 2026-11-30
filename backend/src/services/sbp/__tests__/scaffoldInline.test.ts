/**
 * The student's scaffold module and the platform's are the SAME derivation.
 *
 * ## Why this test is the load-bearing one
 *
 * `demoScaffold/events.ts` is the source. The server imports it directly, and
 * `scripts/lib/inlineScaffold.js` emits `demoKitAssets/scaffold-demo-events.mjs` from the same
 * bytes for students to run with node. The whole point of that arrangement is that there is one
 * derivation rather than two, and the only thing that can hold that claim up is a test which
 * runs BOTH and compares the output.
 *
 * Without it the arrangement is worse than two honest copies: it would look like one source
 * while quietly shipping a stale file, and the staleness would surface as a demo that differs
 * from the one the platform generated for the same plan.
 *
 * `demoKit.drift.test.ts` already proves the shipped bundle matches the file on disk. This
 * proves the file on disk matches the TypeScript it claims to come from, and that both compute
 * the same answer.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

import { buildEvents, type BuildEventsInput } from '../demoScaffold/events';

/* eslint-disable @typescript-eslint/no-var-requires */
const { emitScaffoldModules } = require(
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'scripts', 'lib', 'inlineScaffold.js'),
) as { emitScaffoldModules: () => Record<string, string> };

const KIT_FILE = path.resolve(__dirname, '..', 'demoKitAssets', 'scaffold-demo-events.mjs');

/** Structurally different plans, because one shape proves one shape. */
const CASES: Array<{ name: string; input: BuildEventsInput }> = [
  {
    name: 'several agents, one of them gated, three work rows',
    input: {
      stories: [
        { id: 'STORY-001', title: 'Create gap', narrative: 'As a scheduler...', fulfills: ['REQ-001', 'REQ-002'] },
        { id: 'STORY-002', title: 'Check compliance', fulfills: ['REQ-006'] },
        { id: 'STORY-003', title: 'Send offers', fulfills: ['REQ-003'] },
        { id: 'STORY-004', title: 'Escalate', fulfills: [] },
        { id: 'STORY-005', title: 'Update schedule' },
        { id: 'STORY-006', title: 'Summarise the day' },
      ],
      agents: [
        { id: 'AGENT-001', name: 'Gap Creator', autonomy_level: 'acts_autonomously', owns: ['STORY-001'] },
        { id: 'AGENT-002', name: 'Compliance Checker', autonomy_level: 'acts_with_approval', owns: ['STORY-002'] },
        { id: 'AGENT-003', name: 'Offer Sender', autonomy_level: 'acts_autonomously', owns: ['STORY-003'] },
      ],
      workIds: ['g101', 'g102', 'g103'],
      projectLabel: 'ShiftFill',
      persona: { name: 'Dana', role: 'Operations manager' },
      base: new Date('2026-01-05T12:00:00Z'),
    },
  },
  {
    name: 'no agents at all, so the system is the actor',
    input: {
      stories: [{ id: 'S1', title: 'Only story' }, { id: 'S2', title: 'Second' }],
      agents: [],
      workIds: [],
      projectLabel: 'Bare build',
      persona: { name: 'You', role: 'Operator' },
      base: new Date('2026-03-02T09:00:00Z'),
    },
  },
  {
    name: 'two gated agents, so one action is left waiting on a person',
    input: {
      stories: [
        { id: 'A1', title: 'One' }, { id: 'A2', title: 'Two' },
        { id: 'A3', title: 'Three' }, { id: 'A4', title: 'Four' },
      ],
      agents: [
        { id: 'X', name: 'Drafter', autonomy_level: 'suggests', owns: ['A1', 'A3'] },
        { id: 'Y', name: 'Releaser', autonomy_level: 'acts_with_approval', owns: ['A2', 'A4'] },
      ],
      workIds: ['r1', 'r2'],
      projectLabel: 'Gated',
      persona: { name: 'Ali', role: 'Owner' },
      base: new Date('2026-07-07T18:30:00Z'),
    },
  },
];

/** Run the SHIPPED module the way a student does: node, as its own file, in a temp directory. */
function runShipped(cases: typeof CASES): unknown[] {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-equiv-'));
  try {
    fs.copyFileSync(KIT_FILE, path.join(root, 'events.mjs'));
    const runner = `
      import { buildEvents } from './events.mjs';
      const cases = ${JSON.stringify(cases.map((c) => c.input))};
      const out = cases.map((c) => buildEvents({ ...c, base: new Date(c.base) }));
      process.stdout.write(JSON.stringify(out));
    `;
    fs.writeFileSync(path.join(root, 'run.mjs'), runner, 'utf8');
    const stdout = execFileSync(process.execPath, [path.join(root, 'run.mjs')], {
      encoding: 'utf8', cwd: root,
    });
    return JSON.parse(stdout);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('one derivation, two consumers', () => {
  it('the file on disk is exactly what the TypeScript emits, so it cannot be stale', () => {
    const emitted = emitScaffoldModules()['scaffold-demo-events.mjs'];
    const onDisk = fs.readFileSync(KIT_FILE, 'utf8');
    // Line endings only: this checkout stores CRLF while the emitter joins with LF, and the
    // VALUES are identical either way. A check that cries wolf gets ignored when it matters.
    expect(onDisk.split('\r\n').join('\n')).toBe(emitted.split('\r\n').join('\n'));
  });

  it('says in its own header that it is generated, so nobody edits the wrong file', () => {
    const onDisk = fs.readFileSync(KIT_FILE, 'utf8');
    expect(onDisk).toContain('GENERATED FILE - DO NOT EDIT BY HAND');
    expect(onDisk).toContain('demoScaffold/events.ts');
  });

  it('the student module and the platform module compute the SAME events', () => {
    /*
     * The claim the whole arrangement rests on. Run as a student runs it (node, its own file)
     * and as the server runs it (an import), on structurally different plans, compared whole.
     */
    const shipped = runShipped(CASES);
    const here = CASES.map((c) => buildEvents(c.input));
    expect(shipped).toHaveLength(CASES.length);
    CASES.forEach((c, i) => {
      expect({ case: c.name, events: shipped[i] })
        .toEqual({ case: c.name, events: JSON.parse(JSON.stringify(here[i])) });
    });
  });

  it('and the cases are not all the same shape, so agreement means something', () => {
    // Three plans that exercise different branches: no agents, one gated agent, two gated.
    const counts = CASES.map((c) => buildEvents(c.input).length);
    expect(new Set(counts).size).toBeGreaterThan(1);
    const actors = CASES.flatMap((c) => buildEvents(c.input).map((e) => e.actor.type));
    expect(new Set(actors)).toEqual(new Set(['agent', 'human', 'system']));
  });
});
