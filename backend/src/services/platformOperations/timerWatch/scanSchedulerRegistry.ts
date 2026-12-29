/**
 * Read the scheduler's two registries from source, and how each entry's runs are recorded.
 *
 * Pure over text, parsed with the TypeScript compiler for the reasons given in ../scanTimers.ts.
 * `typescript` is a devDependency, so nothing in the running server may import this file: production
 * reads the generated data/platformOperations/schedulerRegistryScan.ts.
 *
 * No line numbers in the output, on purpose. timerScan.ts carries them, so every pull request that moves
 * a line in the scheduler has to regenerate it; this list changes only when an entry does.
 *
 * What it refuses to guess: a wrapper it does not know is `unknown`, and a row passed as a constant
 * (runCampaignPerformance) is `runAgent` with row null. Both end as "cannot tell", never as a verdict.
 * A registry that is missing or holds an entry it cannot read is an error, never a shorter list.
 */
import ts from 'typescript';
import type { Recording, SchedulerRegistryEntry } from './timerWatchTypes';

const REGISTRIES = ['SCHEDULE_REGISTRY', 'DYNAMIC_SCHEDULE_REGISTRY'] as const;

export class SchedulerSourceError extends Error {
  readonly errorClass = 'ContractViolation';
}

const parse = (name: string, text: string): ts.SourceFile => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const literal = (n: ts.Node | undefined): string | null => (n && ts.isStringLiteralLike(n) ? n.text : null);

/** The first value `pick` returns for a node, depth first. */
function find<T>(root: ts.Node, pick: (n: ts.Node) => T | null): T | null {
  const own = pick(root);
  if (own !== null) return own;
  let found: T | null = null;
  ts.forEachChild(root, (c) => { if (found === null) found = find(c, pick); });
  return found;
}

function initializerOf(sf: ts.SourceFile, name: string): ts.Expression {
  const init = find(sf, (n) => (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name ? n.initializer ?? null : null));
  if (!init) throw new SchedulerSourceError(`${name} not found; the scheduler source has changed shape`);
  return init;
}

function property(obj: ts.ObjectLiteralExpression, key: string): ts.Expression | undefined {
  const p = obj.properties.find((x): x is ts.PropertyAssignment => ts.isPropertyAssignment(x) && x.name.getText() === key);
  return p?.initializer;
}

/** The first argument of the first call to `fn` inside `root`, or undefined when it is never called. */
function firstArgOfCall(root: ts.Node, fn: string): ts.Expression | undefined {
  return find(root, (n) => (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === fn ? n.arguments[0] ?? null : null)) ?? undefined;
}

/** The row a runner in aiOrchestrator.ts looks up by name itself: AiAgent.findOne({ where: { agent_name: 'X' } }). */
function ownRow(body: ts.Node): string | null {
  return find(body, (n) => {
    if (!ts.isCallExpression(n) || n.expression.getText() !== 'AiAgent.findOne') return null;
    return find(n, (p) => (ts.isPropertyAssignment(p) && p.name.getText() === 'agent_name' ? literal(p.initializer) : null));
  });
}

function recordedBy(runner: ts.Expression | undefined, orchestrator: ts.SourceFile, agentName: string): { how: Recording; row: string | null } {
  if (!runner) return { how: 'unknown', row: null };
  const tracked = firstArgOfCall(runner, 'trackAgentRun');
  if (tracked) return { how: 'trackAgentRun', row: literal(tracked) };
  // A director's gate records on the entry's own name (workforce/directorActions.ts passes it on).
  if (runner.getText().includes('directorActions')) return { how: 'director_gate', row: agentName };
  if (!ts.isIdentifier(runner)) return { how: 'unknown', row: null };
  const fn = orchestrator.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === runner.text);
  if (!fn?.body) return { how: 'unknown', row: null };
  const first = fn.body.statements[0];
  if (first && ts.isReturnStatement(first) && first.expression) {
    const call = first.expression;
    if (ts.isCallExpression(call) && call.expression.getText() === 'runAgent') return { how: 'runAgent', row: literal(call.arguments[0]) };
  }
  const row = ownRow(fn.body);
  return row ? { how: 'own_row', row } : { how: 'unknown', row: null };
}

export function scanSchedulerRegistry(schedulerText: string, orchestratorText: string): SchedulerRegistryEntry[] {
  const scheduler = parse('aiOpsScheduler.ts', schedulerText);
  const orchestrator = parse('aiOrchestrator.ts', orchestratorText);
  const instrumented = new Set<string>();
  const set = initializerOf(scheduler, 'UNINSTRUMENTED_AGENTS');
  const names = ts.isNewExpression(set) ? set.arguments?.[0] : undefined;
  if (!names || !ts.isArrayLiteralExpression(names)) throw new SchedulerSourceError('UNINSTRUMENTED_AGENTS is not a Set of names');
  names.elements.forEach((e) => { const n = literal(e); if (n) instrumented.add(n); });

  return REGISTRIES.flatMap((registry) => {
    const list = initializerOf(scheduler, registry);
    if (!ts.isArrayLiteralExpression(list)) throw new SchedulerSourceError(`${registry} is not an array literal`);
    return list.elements.map((e, i): SchedulerRegistryEntry => {
      const obj = ts.isObjectLiteralExpression(e) ? e : null;
      const agentName = obj && literal(property(obj, 'agentName'));
      const schedule = obj && literal(property(obj, 'hardcodedSchedule'));
      const label = obj && literal(property(obj, 'label'));
      if (!obj || !agentName || !schedule || !label) throw new SchedulerSourceError(`${registry} entry ${i + 1} cannot be read`);
      const { how, row } = registry === 'DYNAMIC_SCHEDULE_REGISTRY' || instrumented.has(agentName)
        ? { how: 'cron_instrumentation' as const, row: agentName }
        : recordedBy(property(obj, 'runner'), orchestrator, agentName);
      return { registry, agentName, label, schedule, how, row };
    });
  });
}
