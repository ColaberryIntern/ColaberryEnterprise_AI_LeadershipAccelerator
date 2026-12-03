import type { ModelStatic, Sequelize } from 'sequelize';

/**
 * Creates every loaded model's table with each model synced exactly ONCE (LB2.3, CC-20261201-hn2n; D8). Integration tests only.
 *
 * Why not `sequelize.sync()`: the model graph has two foreign-key cycles (openclaw_responses <-> openclaw_signals and
 * brands <-> journey_programs), so Sequelize 6 takes `_syncModelsWithCyclicReferences`, which syncs EVERY model twice: first
 * without foreign keys, then again with `alter: true`. `Model.sync` decides which indexes are missing by comparing names
 * (`existingIndexes.some((i) => i.name === index.name)`), and Postgres cuts names to 63 characters. The generated name of
 * AgentDomainToolRequestDecision's index (`agent_domain_tool_request_decisions_change_request_id_decided_at`) is 64, so
 * the second pass never finds it and creates it again: `42P07 relation ... already exists` (CI, 2026-12-02 15:26:09 UTC).
 * It is the only generated or named index over 63 characters among the loaded models (syncModelsOnce.test.ts checks).
 *
 * What this does instead, with Sequelize's own `Model.sync` and `QueryInterface.changeColumn` only:
 *   1  `planModelSync` orders the models by their foreign keys, the way Sequelize's own topological sort reads them. When
 *      only cycles are left, it picks ONE model of the cycle to create without its foreign keys (preferring a model with no
 *      attribute-level `unique`, then fewest unmet dependencies, then name), and goes on. Every model is in the plan once.
 *   2  Each model is synced once, in that order (`withoutForeignKeyConstraints` for the deferred ones only).
 *   3  For each deferred model, each attribute that has `references` gets its foreign key with `changeColumn` (what
 *      Sequelize's own alter pass does for that column). A failure there is recorded by the SQL error recorder and returned,
 *      not thrown: the column exists; only that foreign key would be missing, and the setup reports it.
 */

type AnyModel = ModelStatic<never>;
type Attr = { field?: string; references?: { model?: unknown }; unique?: unknown };

/** The table key Sequelize's topological sort uses: `schema.table` when a schema is set, else the table name. */
export function tableKey(m: AnyModel): string {
  const t = m.getTableName() as unknown;
  if (t && typeof t === 'object') { const o = t as { schema?: string; tableName: string }; return o.schema ? `${o.schema}.${o.tableName}` : o.tableName; }
  return String(t);
}

function depsOf(m: AnyModel): string[] {
  const self = tableKey(m);
  const deps = new Set<string>();
  for (const a of Object.values(m.rawAttributes as Record<string, Attr>)) {
    const ref = a.references?.model;
    if (!ref) continue;
    const key = typeof ref === 'object' ? `${(ref as { schema?: string }).schema}.${(ref as { tableName: string }).tableName}` : String(ref);
    if (key !== self) deps.add(key);
  }
  return [...deps];
}

const hasUniqueAttribute = (m: AnyModel) => Object.values(m.rawAttributes as Record<string, Attr>).some((a) => !!a.unique);

/** Strongly connected groups of size > 1 among `nodes` (Tarjan), each sorted by name. */
function cycles(nodes: string[], edges: Map<string, string[]>): string[][] {
  const index = new Map<string, number>(); const low = new Map<string, number>(); const on = new Set<string>(); const stack: string[] = [];
  const out: string[][] = []; let i = 0;
  const visit = (v: string): void => {
    index.set(v, i); low.set(v, i); i++; stack.push(v); on.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const group: string[] = []; let w: string;
      do { w = stack.pop()!; on.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1) out.push(group.sort());
    }
  };
  for (const v of [...nodes].sort()) if (!index.has(v)) visit(v);
  return out;
}

export interface SyncPlan { order: Array<{ model: AnyModel; key: string; withoutForeignKeys: boolean }>; deferred: string[] }

/** Pure: the order to sync `models` in, each once, and which ones are created without their foreign keys first. */
export function planModelSync(models: readonly AnyModel[]): SyncPlan {
  const byKey = new Map(models.map((m) => [tableKey(m), m] as const));
  const known = (d: string) => byKey.has(d);
  const created = new Set<string>();
  const remaining = new Set(byKey.keys());
  const order: SyncPlan['order'] = [];
  const deferred: string[] = [];
  const unmet = (k: string) => depsOf(byKey.get(k)!).filter((d) => known(d) && !created.has(d));
  while (remaining.size) {
    const ready = [...remaining].filter((k) => unmet(k).length === 0).sort();
    if (ready.length) {
      for (const k of ready) { order.push({ model: byKey.get(k)!, key: k, withoutForeignKeys: false }); created.add(k); remaining.delete(k); }
      continue;
    }
    const edges = new Map([...remaining].map((k) => [k, unmet(k).filter((d) => remaining.has(d))] as const));
    const groups = cycles([...remaining], edges);
    if (!groups.length) throw new Error('planModelSync: no model is ready and no cycle was found');
    const pick = groups[0].map((k) => ({ k, u: hasUniqueAttribute(byKey.get(k)!) ? 1 : 0, n: unmet(k).length }))
      .sort((a, b) => a.u - b.u || a.n - b.n || a.k.localeCompare(b.k))[0].k;
    order.push({ model: byKey.get(pick)!, key: pick, withoutForeignKeys: true });
    deferred.push(pick); created.add(pick); remaining.delete(pick);
  }
  return { order, deferred };
}

/** Syncs every loaded model once (see the header). Returns the deferred foreign keys that could not be added. */
export async function syncModelsOnce(sequelize: Sequelize): Promise<{ deferred: string[]; foreignKeysNotAdded: string[] }> {
  const plan = planModelSync(sequelize.modelManager.models as unknown as AnyModel[]);
  for (const step of plan.order) {
    await step.model.sync(step.withoutForeignKeys ? { withoutForeignKeyConstraints: true } as never : {});
  }
  const qi = sequelize.getQueryInterface();
  const foreignKeysNotAdded: string[] = [];
  for (const key of plan.deferred) {
    const model = plan.order.find((s) => s.key === key)!.model;
    for (const [name, attr] of Object.entries(model.rawAttributes as Record<string, Attr>)) {
      if (!attr.references?.model) continue;
      const column = attr.field ?? name;
      try {
        await qi.changeColumn(model.getTableName() as never, column, attr as never);
      } catch {
        // Recorded by the SQL error recorder (code and object only); the setup reports this list and continues.
        foreignKeysNotAdded.push(`${key}.${column}`);
      }
    }
  }
  return { deferred: plan.deferred, foreignKeysNotAdded };
}
