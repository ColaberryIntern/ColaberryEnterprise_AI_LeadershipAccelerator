/**
 * `recordQueuedScore` is called from inside `enqueueOutbound`, on the path a composed message
 * takes to reach Ali's review. That placement is what this suite is about.
 *
 * The contract has two halves and both are load-bearing:
 *
 *  1. **It never rejects.** A throw here would propagate into `enqueueOutbound`'s try block,
 *     whose catch reads any exception as the idempotency-key collision. The message would be
 *     reported as a duplicate of itself, or worse, never queued at all. An evidence log is not
 *     allowed to be the reason a message fails to reach a person.
 *  2. **It never takes longer than `timeoutMs`.** Swallowing exceptions does nothing about a
 *     query that hangs, and a hang on this path is a Maya who silently stops composing.
 *
 * Every failure mode below is tested as a RESOLVED outcome rather than an absence of a crash,
 * because "it did not throw" and "it reported what happened" are different claims and only the
 * second one leaves a trace somebody can read afterwards.
 */

import {
  CAPTURE_TIMEOUT_MS,
  recordQueuedScore,
  type ShadowCaptureInput,
  type ShadowRecordDeps,
} from '../outboundShadowRecord';
import type { OutboundConfidence } from '../outboundConfidence';

const INPUT: ShadowCaptureInput = {
  approvalId: '11111111-1111-4111-8111-111111111111',
  capability: 'sendEmail',
  composedBy: 'explorer_growth:22222222-2222-4222-8222-222222222222',
  correlationId: 'corr-1',
};

function confidence(percent: number | null = 41): OutboundConfidence {
  return {
    percent,
    coverage: 65,
    inputs: [
      { key: 'engagement', label: 'E', why: '', weight: 30, measured: '7 of 100', normalized: 0.07, recorded: true },
      { key: 'agreement', label: 'A', why: '', weight: 20, measured: '4 approved, 1 rejected', normalized: 0.8, recorded: true },
    ],
    caveats: ['shadow mode'],
  };
}

type Persisted = Parameters<ShadowRecordDeps['persist']>[0];

function deps(over: Partial<ShadowRecordDeps> = {}): {
  deps: ShadowRecordDeps; persisted: Persisted[];
} {
  const persisted: Persisted[] = [];
  return {
    persisted,
    deps: {
      score: async () => ({ confidence: confidence(), decisionId: '22222222-2222-4222-8222-222222222222' }),
      persist: async (row) => { persisted.push(row); },
      now: () => new Date('2026-12-05T18:00:00.000Z'),
      timeoutMs: 50,
      ...over,
    },
  };
}

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  jest.spyOn(console, 'log').mockImplementation((line) => { logs.push(String(line)); });
});
afterEach(() => { jest.restoreAllMocks(); });

describe('the happy path stores the reading as it stood at queue time', () => {
  it('persists the percentage, the coverage and every input', async () => {
    const { deps: d, persisted } = deps();
    const result = await recordQueuedScore(INPUT, d);

    expect(result).toEqual({ recorded: true, outcome: 'recorded', percent: 41 });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      approval_id: INPUT.approvalId,
      capability: 'sendEmail',
      composed_by: INPUT.composedBy,
      correlation_id: 'corr-1',
      decision_id: '22222222-2222-4222-8222-222222222222',
      percent: 41,
      coverage: 65,
    });
    // The full input list, not a summary. A later analysis has to be able to recompose the score
    // with one input removed, which is impossible from the percentage alone.
    expect(persisted[0].inputs.map((i) => i.key)).toEqual(['engagement', 'agreement']);
    expect(persisted[0].caveats).toEqual(['shadow mode']);
  });

  it('stamps captured_at from the injected clock, not from the database default', async () => {
    const { deps: d, persisted } = deps();
    await recordQueuedScore(INPUT, d);
    expect(persisted[0].captured_at.toISOString()).toBe('2026-12-05T18:00:00.000Z');
  });

  /**
   * A null percentage is "no score", and it must survive the write as null. Stored as 0 it would
   * read in a sweep as the lowest possible confidence, which asserts a measurement nobody took
   * and would make every threshold look safer than it is.
   */
  it('stores a null percentage as null, never as zero', async () => {
    const { deps: d, persisted } = deps({
      score: async () => ({ confidence: confidence(null), decisionId: null }),
    });
    const result = await recordQueuedScore(INPUT, d);
    expect(result.percent).toBeNull();
    expect(persisted[0].percent).toBeNull();
    expect(persisted[0].decision_id).toBeNull();
  });
});

describe('it never rejects, whatever fails', () => {
  it('reports `failed` when the score throws', async () => {
    const { deps: d, persisted } = deps({
      score: async () => { throw new Error('decision lookup exploded'); },
    });
    await expect(recordQueuedScore(INPUT, d)).resolves.toEqual({ recorded: false, outcome: 'failed' });
    expect(persisted).toHaveLength(0);
  });

  it('reports `failed` when the write throws', async () => {
    const { deps: d } = deps({ persist: async () => { throw new Error('no such table'); } });
    await expect(recordQueuedScore(INPUT, d)).resolves.toEqual({ recorded: false, outcome: 'failed' });
  });

  it('reports `failed` when the score throws something that is not an Error', async () => {
    const { deps: d } = deps({ score: async () => { throw 'a string'; } });
    await expect(recordQueuedScore(INPUT, d)).resolves.toEqual({ recorded: false, outcome: 'failed' });
  });

  it('reports `no_score_available` when there is nothing to store', async () => {
    const { deps: d, persisted } = deps({ score: async () => null });
    await expect(recordQueuedScore(INPUT, d))
      .resolves.toEqual({ recorded: false, outcome: 'no_score_available' });
    expect(persisted).toHaveLength(0);
  });

  /**
   * The duplicate is success, not failure. `uq_moss_approval_id` means one reading per message,
   * so a replayed compose must leave the first reading alone rather than weight the same message
   * twice in a sweep.
   */
  it('reports `already_recorded` on the unique-index collision', async () => {
    const err = new Error('duplicate key value violates unique constraint "uq_moss_approval_id"');
    err.name = 'SequelizeUniqueConstraintError';
    const { deps: d } = deps({ persist: async () => { throw err; } });
    await expect(recordQueuedScore(INPUT, d))
      .resolves.toEqual({ recorded: false, outcome: 'already_recorded' });
  });

  it('recognises the collision from the message alone, without the Sequelize error name', async () => {
    const { deps: d } = deps({
      persist: async () => { throw new Error('violates unique constraint uq_moss_approval_id'); },
    });
    await expect(recordQueuedScore(INPUT, d))
      .resolves.toEqual({ recorded: false, outcome: 'already_recorded' });
  });

  it('logs every failure, so a missing reading is visible rather than merely absent', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { deps: d } = deps({ persist: async () => { throw new Error('boom'); } });
    await recordQueuedScore(INPUT, d);
    const all = [...logs, ...warn.mock.calls.map((c) => String(c[0]))].join('\n');
    expect(all).toContain('maya_outbound_shadow_capture_failed');
    expect(all).toContain('corr-1');
  });
});

describe('it is bounded in time, because it sits on the composing path', () => {
  it('gives up rather than hanging, and says so', async () => {
    const { deps: d, persisted } = deps({
      // Never settles. Without the race this call would never return and `enqueueOutbound` would
      // never return either.
      score: () => new Promise(() => {}),
      timeoutMs: 20,
    });
    const started = Date.now();
    await expect(recordQueuedScore(INPUT, d))
      .resolves.toEqual({ recorded: false, outcome: 'timed_out' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(persisted).toHaveLength(0);
  });

  it('does not time out work that finishes inside the budget', async () => {
    const { deps: d } = deps({
      score: async () => {
        await new Promise((r) => { setTimeout(r, 5); });
        return { confidence: confidence(), decisionId: null };
      },
      timeoutMs: 500,
    });
    const result = await recordQueuedScore(INPUT, d);
    expect(result.outcome).toBe('recorded');
  });

  it('has a default budget, so a caller that passes no deps is still bounded', () => {
    expect(CAPTURE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(CAPTURE_TIMEOUT_MS).toBeLessThanOrEqual(10000);
  });
});

describe('it cannot decide or send anything', () => {
  const source = require('fs').readFileSync(
    require('path').join(__dirname, '..', 'outboundShadowRecord.ts'), 'utf8',
  );

  /**
   * A text scan, and a blunt one on purpose. The module's job is to write one row to a table with
   * no status column; if it ever grows a reference to the approve, reject or deliver path, the
   * evidence log has become part of the decision path and the whole sequence Ali chose - evidence,
   * then shadow, then live - has been skipped.
   */
  it('references no approval, rejection or delivery function', () => {
    const body = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const forbidden of [
      'approveOutbound', 'rejectOutbound', 'deliverOutboundRow', 'sendEmail(',
      'emailService', 'mandrill', 'decided_by', 'status:',
    ]) {
      expect(body).not.toContain(forbidden);
    }
  });

  /** The control: the scan is reading the real file and the stripping left the code behind. */
  it('control: the scanned source is the module', () => {
    expect(source).toContain('export async function recordQueuedScore');
    expect(source.length).toBeGreaterThan(2000);
  });

  it('writes to the shadow table and to nothing else', () => {
    const models = [...source.matchAll(/['"]\.\.\/\.\.\/models\/([A-Za-z]+)['"]/g)].map((m) => m[1]);
    expect(models).toEqual(['MayaOutboundShadowScore']);
  });

  /**
   * The model is imported inside the write function, not at the top of the file. A top-level
   * model import runs `Model.init` against the shared sequelize instance as soon as this module
   * resolves, and `enqueueOutbound` resolves it on the composing path: forty queue tests failed
   * on precisely that, inside the try block that reads any exception as a duplicate key.
   */
  it('constructs no model until a row is actually written', () => {
    expect(source).not.toMatch(/^import MayaOutboundShadowScore/m);
    expect(source).toMatch(/await import\('\.\.\/\.\.\/models\/MayaOutboundShadowScore'\)/);
  });
});
