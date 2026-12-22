/**
 * The shadow record records. It does not decide, it does not send, and it does not block.
 *
 * Those three are claims about how this build is WIRED rather than about what any one function
 * returns, so they are asserted against the source of the modules that do the wiring. The reason
 * to spend a suite on it: `outboundAutomationControls.ts` describes the sequence Ali chose as
 * "evidence, then shadow, then live", and the failure mode of a shadow build is not a wrong
 * number. It is a shadow build that quietly became the live one, by growing a threshold read, or
 * by becoming something a composed message can fail on.
 *
 * `human_approval` is still the invariant: nothing Maya writes leaves until a named person reads
 * that exact message and clicks. Nothing in this change touches that, and the last block proves
 * the control panel still says so.
 */

import * as fs from 'fs';
import * as path from 'path';
import { composeConfidence, weightedPercent, type ConfidenceInput } from '../outboundConfidence';

const DIR = path.join(__dirname, '..');

function read(file: string): string {
  return fs.readFileSync(path.join(DIR, file), 'utf8');
}

function codeOnly(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('the enqueue hook cannot stop a message reaching the review queue', () => {
  const source = read('mayaOutboundQueue.ts');
  const code = codeOnly(source);

  it('control: the scan is reading the queue service', () => {
    expect(source).toContain('export async function enqueueOutbound');
    expect(code).toContain('recordQueuedScore');
    expect(code.length).toBeGreaterThan(5000);
  });

  /**
   * The result is deliberately not assigned. A capture outcome that fed an `if` would make the
   * evidence log load-bearing for the thing it observes, which is the one thing it may never be.
   */
  it('ignores the capture result rather than branching on it', () => {
    expect(code).not.toMatch(/(const|let)\s+\w+\s*=\s*await\s+recordQueuedScore/);
    expect(code).not.toMatch(/if\s*\(\s*[^)]*recordQueuedScore/);
    expect(code).not.toMatch(/recordQueuedScore[^;]*\)\s*\.\s*recorded/);
  });

  /**
   * Defence in depth against this file's own catch. `enqueueOutbound` wraps the create in a try
   * whose catch reads any exception as the idempotency-key collision and reports `deduped: true`.
   * A foreign error class arriving from the capture would therefore be misreported as a
   * duplicate of the message that was just queued.
   */
  it('guards the call with its own catch, so no foreign error reaches the dedupe branch', () => {
    expect(code).toMatch(/recordQueuedScore\([\s\S]{0,400}?\)\s*\.catch\(/);
  });

  it('takes the reading at enqueue and nowhere else', () => {
    // One call site. A second one on the approve or reject path would capture the score AFTER the
    // decision, and `agreement` counts decided rows, so the reading would include the very
    // decision it is supposed to predict.
    expect(code.match(/recordQueuedScore\(/g) ?? []).toHaveLength(1);
    const hook = code.indexOf('recordQueuedScore(');
    const approve = code.indexOf('export async function approveOutbound');
    expect(hook).toBeGreaterThan(-1);
    expect(approve).toBeGreaterThan(-1);
    expect(hook).toBeLessThan(approve);
  });

  it('is not called from the decision paths at all', () => {
    for (const file of ['outboundPacing.ts', 'outboundConfidence.ts', 'outboundAutomationControls.ts']) {
      expect(read(file)).not.toContain('recordQueuedScore');
    }
  });
});

describe('neither shadow module reads a threshold', () => {
  const record = codeOnly(read('outboundShadowRecord.ts'));
  const review = codeOnly(read('outboundShadowReview.ts'));

  /**
   * The slider does not exist yet, so nothing may read one. A module that resolved a configured
   * threshold would be the live feature wearing the shadow feature's name.
   */
  it('resolves no setting, flag or environment value', () => {
    for (const body of [record, review]) {
      expect(body).not.toContain('getSetting');
      expect(body).not.toContain('process.env');
      expect(body).not.toContain('auto_approve_confidence');
      expect(body).not.toContain('resolveExplorerGrowthFlags');
    }
  });

  it('the review writes nothing', () => {
    for (const forbidden of ['.create(', '.update(', '.destroy(', '.save(', 'INSERT', 'UPDATE ']) {
      expect(review).not.toContain(forbidden);
    }
    // ...and it reads only the two columns the join needs from the approvals side, so no body
    // and no recipient address is pulled into an analysis.
    expect(review).toContain("attributes: ['id', 'status']");
  });

  it('control: the review source is the module and the write-scan words would be found', () => {
    expect(review).toContain('export async function reviewShadowRecord');
    expect(record).toContain('.create(');
  });
});

describe('the read route is GET only', () => {
  const routes = fs.readFileSync(
    path.join(DIR, '..', '..', 'routes', 'admin', 'mayaOutboundRoutes.ts'), 'utf8',
  );
  const code = codeOnly(routes);

  it('exposes the shadow record for reading and offers no way to set anything', () => {
    expect(code).toContain("router.get(\n  '/api/admin/maya/outbound-shadow-record'");
    expect(code).not.toMatch(/router\.(post|put|patch|delete)\([^)]*shadow/i);
    expect(code).not.toMatch(/router\.(post|put|patch|delete)\([^)]*threshold/i);
  });

  /**
   * The path avoids `/outbound/:id`, which is registered above it and would otherwise swallow
   * `/outbound/shadow-record` and answer 400 "must be a uuid". Reordering the routes would also
   * work and is the worse fix: mount order here and in `adminRoutes.ts` is test-pinned so a path
   * cannot quietly change meaning.
   */
  it('does not sit under the :id route that would shadow it', () => {
    expect(code).not.toContain("'/api/admin/maya/outbound/shadow-record'");
    expect(code.indexOf("'/api/admin/maya/outbound/:id'"))
      .toBeLessThan(code.indexOf("'/api/admin/maya/outbound-shadow-record'"));
  });

  it('control: the route scan is reading the real router', () => {
    expect(code).toContain("router.get(\n  '/api/admin/maya/outbound-shadow-record'");
    expect(code).toContain('export default router');
  });
});

describe('the arithmetic the sweep recomposes is the arithmetic the product uses', () => {
  function inputs(): ConfidenceInput[] {
    return [
      { key: 'engagement', label: 'E', why: '', weight: 30, measured: '', normalized: 0.1, recorded: true },
      { key: 'intent', label: 'I', why: '', weight: 20, measured: '', normalized: 0, recorded: true },
      { key: 'fit', label: 'F', why: '', weight: 15, measured: '', normalized: null, recorded: false },
      { key: 'clarity', label: 'C', why: '', weight: 15, measured: '', normalized: 1, recorded: true },
      { key: 'agreement', label: 'A', why: '', weight: 20, measured: '', normalized: 0.8, recorded: true },
    ];
  }

  /**
   * `weightedPercent` was extracted from `composeConfidence` so the stored reading and the
   * recomposed one cannot be computed by two drifting copies of the same formula. This asserts
   * the extraction did not change the live number.
   */
  it('composeConfidence returns exactly weightedPercent over its own inputs', async () => {
    const confidence = await composeConfidence(
      { capability: 'sendEmail' },
      {
        decision_id: 'd', decision_date: '2026-12-05', mode: 'shadow', primary_state: null,
        overlays: [], e_score: 10, i_score: 0, f_score: null, selected_action: null,
        reason: '', candidates: [], suppressed: [], assets: [], ai_involved: false,
        ai_rationale: null, ruleset_version: 'v1', executed: false,
      },
      { agreement: async () => ({ approved: 4, rejected: 1 }) },
    );
    expect(confidence.percent).toBe(weightedPercent(confidence.inputs));
  });

  it('drops the excluded input from the DENOMINATOR, not into it as a zero', () => {
    // With agreement excluded: 30*0.1 + 20*0 + 15*1 = 18 over a weight of 65 -> 28%. Counting
    // agreement as a zero instead of removing it would give 18/85 -> 21%, which would assert a
    // measurement of "never agreed" about a reviewer who has agreed four times in five.
    expect(weightedPercent(inputs(), ['agreement'])).toBe(28);
    // And with it: 18 + 20*0.8 = 34 over a weight of 85 -> 40%. `fit` is unrecorded in both, and
    // its 15 is out of the denominator in both, by the same rule.
    expect(weightedPercent(inputs())).toBe(40);
  });

  it('returns null, never zero, when nothing is left to average', () => {
    expect(weightedPercent([])).toBeNull();
    expect(weightedPercent(inputs(), ['engagement', 'intent', 'clarity', 'agreement'])).toBeNull();
    const recordedButUnmeasured: ConfidenceInput[] = [
      { key: 'x', label: '', why: '', weight: 10, measured: '', normalized: null, recorded: true },
    ];
    expect(weightedPercent(recordedButUnmeasured)).toBeNull();
  });
});

describe('the invariant this build does not touch', () => {
  const controls = read('outboundAutomationControls.ts');

  it('still reports a person approving every message as enforced', () => {
    expect(controls).toContain("key: 'human_approval'");
    expect(controls).toContain("Not a setting. The one exception is Explorer auto-approval");
  });

  it('still reports the auto-approve threshold as not built', () => {
    const at = controls.indexOf("key: 'auto_approve_confidence'");
    expect(at).toBeGreaterThan(-1);
    const block = controls.slice(at, at + 1200);
    expect(block).toContain("state: 'not_built'");
    expect(block).toContain('settable: false');
  });

  it('points a reader at the shadow record rather than at a slider', () => {
    const at = controls.indexOf("key: 'auto_approve_confidence'");
    const block = controls.slice(at, at + 1200);
    expect(block).toContain('/api/admin/maya/outbound-shadow-record');
    expect(block).toContain('No score alone sends anything');
  });

  it('has no setter in the controls module', () => {
    const code = codeOnly(controls);
    expect(code).not.toMatch(/export\s+(async\s+)?function\s+set/);
  });
});
