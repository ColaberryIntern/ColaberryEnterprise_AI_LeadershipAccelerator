import type { ModelStatic } from 'sequelize';
import { planModelSync, tableKey } from './helpers/syncModelsOnce';

/**
 * UNIT test of the D8 setup's sync plan (LB2.3, CC-20261201-hn2n), on the REAL model graph: models/index plus the gov and runtime
 * models the setup loads. No database: loading models only defines them. It proves, before CI does:
 *   - every model is planned exactly once (so no index is ever compared twice, the 42P07 failure CI showed on 2026-12-02);
 *   - every foreign key of a model that is created WITH its keys points to a table created earlier;
 *   - only one model per foreign-key cycle is created without its keys, and it has no attribute-level `unique`;
 *   - every foreign key points to a table some loaded model creates;
 *   - the only index name over Postgres's 63 characters is the one CI tripped on, so that class of problem is known.
 */

type M = ModelStatic<never>;
type Attr = { references?: { model?: unknown }; unique?: unknown };
const refKey = (r: unknown) => (typeof r === 'object' && r !== null ? `${(r as { schema?: string }).schema}.${(r as { tableName: string }).tableName}` : String(r));

describe('planModelSync on the real model graph', () => {
  let models: M[];
  beforeAll(async () => {
    await import('../../models');
    await Promise.all([
      import('../../models/GovQualification'), import('../../models/GovAiVetting'), import('../../models/GovProposalDocumentGap'),
      import('../../models/GovProposalDocument'), import('../../models/GovProposalDocumentVersion'), import('../../models/GovProposalGateReview'),
      import('../../models/MentorTurn'), import('../../models/PortfolioArtifact'),
    ]);
    const { sequelize } = await import('../../config/database');
    models = sequelize.modelManager.models as unknown as M[];
  }, 120_000);

  test('every model once; keys only point backwards; only the cycles are broken', () => {
    const plan = planModelSync(models);
    const keys = plan.order.map((s) => s.key);
    expect(new Set(keys).size).toBe(models.length);
    expect(keys).toHaveLength(models.length);
    expect(plan.deferred).toEqual(['brands', 'openclaw_signals']);
    const position = new Map(keys.map((k, i) => [k, i] as const));
    const late: string[] = [];
    for (const step of plan.order) {
      if (step.withoutForeignKeys) continue;
      for (const a of Object.values(step.model.rawAttributes as Record<string, Attr>)) {
        const target = a.references?.model ? refKey(a.references.model) : null;
        if (target && target !== step.key && !(position.get(target)! < position.get(step.key)!)) late.push(`${step.key} -> ${target}`);
      }
    }
    expect(late).toEqual([]);
    for (const k of plan.deferred) {
      expect(Object.values(plan.order.find((s) => s.key === k)!.model.rawAttributes as Record<string, Attr>).some((a) => !!a.unique)).toBe(false);
    }
  });

  test('every foreign key points to a table a loaded model creates', () => {
    const tables = new Set(models.map(tableKey));
    const orphans = models.flatMap((m) => Object.values(m.rawAttributes as Record<string, Attr>)
      .filter((a) => a.references?.model && !tables.has(refKey(a.references.model))).map((a) => `${tableKey(m)} -> ${refKey(a.references!.model)}`));
    expect(orphans).toEqual([]);
  });

  test('the only index name over 63 characters is agent_domain_tool_request_decisions (64)', () => {
    const long = models.flatMap((m) => ((m as unknown as { _indexes?: Array<{ name?: string }> })._indexes ?? [])
      .filter((i) => String(i.name ?? '').length > 63).map((i) => `${tableKey(m)}:${i.name}`));
    expect(long).toEqual(['agent_domain_tool_request_decisions:agent_domain_tool_request_decisions_change_request_id_decided_at']);
  });
});

describe('planModelSync on a small graph', () => {
  const fake = (table: string, refs: string[], unique = false) => ({
    getTableName: () => table,
    rawAttributes: Object.fromEntries([
      ...refs.map((r, i): [string, Attr] => [`r${i}`, { references: { model: r } }]),
      ...(unique ? [['u', { unique: true }] as [string, Attr]] : []),
    ]),
  }) as unknown as M;
  test('a chain is ordered; a two-model cycle breaks at the model without a unique attribute', () => {
    const plan = planModelSync([fake('c', ['b']), fake('b', ['a']), fake('a', []), fake('x', ['y'], true), fake('y', ['x']), fake('z', ['x'])]);
    expect(plan.order.map((s) => `${s.key}${s.withoutForeignKeys ? '*' : ''}`)).toEqual(['a', 'b', 'c', 'y*', 'x', 'z']);
    expect(plan.deferred).toEqual(['y']);
  });
  test('a self reference is not a cycle', () => {
    expect(planModelSync([fake('t', ['t'])]).deferred).toEqual([]);
  });
});
