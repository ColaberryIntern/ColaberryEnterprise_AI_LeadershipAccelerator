/**
 * Run a Solution Pack's acceptance conversations (the pack content's "Acceptance test conversations", which must pass
 * before any flyer prints) against the REAL demo prompt builder and the REAL model client, scored by the declarative
 * checks of an acceptance spec (services/solutionPacks/packAcceptanceSpec.ts, packAcceptanceLibrary.ts).
 *
 * Without --spec it runs the insurance spec (services/solutionPacks/__fixtures__/insurance.acceptance.json), which
 * reproduces the original hard-coded insurance run exactly (packAcceptanceParity.test.ts proves it). A new pack needs
 * only its own spec file, kept with the pack content (outside the public repo when it holds real copy or prices).
 *
 * NOT for CI: it calls the model (cost, network, nondeterminism). The checks and the runner are unit-tested with a
 * fake model instead (services/solutionPacks/__tests__/).
 *
 * The calls are tagged workflow 'synapse_connect_pack_acceptance', so they do not count against the public demo's
 * daily call ceiling (that counts 'synapse_connect_pack_demo' only), though they are logged and costed like any call.
 *
 * Failure: an unreadable or invalid pack or spec, a spec this pack cannot run, or a model error ends the run with one
 * structured error line and exit code 1 (no retry; a person reruns it). Exit code 1 too if any check fails.
 *
 * Run (backend container, with the model key set):
 *   node dist/scripts/runSolutionPackAcceptance.js /path/to/pack.json
 *   node dist/scripts/runSolutionPackAcceptance.js /path/to/pack.json --spec /path/to/spec.acceptance.json
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import { jsonCall } from '../services/synapseConnect/connectModelClient';
import { TIMEOUT_MS, type CompleteFn } from '../services/solutionPacks/packDemo';
import { parsePack, type SolutionPackInput } from '../services/solutionPacks/packSchema';
import { parseAcceptanceSpec, type AcceptanceSpec } from '../services/solutionPacks/packAcceptanceSpec';
import { runSpec } from '../services/solutionPacks/packAcceptanceRun';
import type { Check } from '../services/solutionPacks/packAcceptanceChecks';
import insuranceSpec from '../services/solutionPacks/__fixtures__/insurance.acceptance.json';

export const ACCEPTANCE_WORKFLOW = 'synapse_connect_pack_acceptance';

/** The default spec: today's insurance acceptance run. */
export const INSURANCE_SPEC: AcceptanceSpec = parseAcceptanceSpec(insuranceSpec);

/** `<pack.json> [--spec <spec.json>]`, or an error message. Pure. */
export function parseArgs(argv: readonly string[]): { pack: string; spec: string | null } | { error: string } {
  const usage = 'Usage: runSolutionPackAcceptance <pack.json> [--spec <spec.json>]';
  const rest = [...argv];
  let spec: string | null = null;
  const at = rest.indexOf('--spec');
  if (at >= 0) {
    spec = rest[at + 1] ?? null;
    if (!spec || spec.startsWith('--')) return { error: usage };
    rest.splice(at, 2);
  }
  if (rest.length !== 1 || rest[0].startsWith('--')) return { error: usage };
  return { pack: rest[0], spec };
}

/** The insurance default, or the given spec file parsed. */
export function loadSpec(file: string | null, read: (f: string) => string = (f) => fs.readFileSync(f, 'utf8')): AcceptanceSpec {
  return file ? parseAcceptanceSpec(JSON.parse(read(file))) : INSURANCE_SPEC;
}

export async function runAcceptance(pack: SolutionPackInput, complete: CompleteFn, spec: AcceptanceSpec = INSURANCE_SPEC): Promise<Check[]> {
  return runSpec(pack, spec, complete);
}

export function formatChecks(checks: readonly Check[]): string {
  const lines = checks.map((c) => `  #${c.conversation} ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${!c.pass && c.detail ? `\n        ${c.detail.slice(0, 300)}` : ''}`);
  const failed = checks.filter((c) => !c.pass).length;
  return [...lines, `${checks.length - failed} passed, ${failed} failed`].join('\n');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if ('error' in args) throw new Error(args.error);
  const pack = parsePack(JSON.parse(fs.readFileSync(args.pack, 'utf8')));
  const spec = loadSpec(args.spec);
  const call = jsonCall({ workflow_id: ACCEPTANCE_WORKFLOW, prompt_version: 'solution-pack-acceptance-v1' }, TIMEOUT_MS);
  const complete: CompleteFn = (req, signal) => call({
    model: req.model, maxTokens: req.maxTokens, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
  }, signal);
  const checks = await runAcceptance(pack, complete, spec);
  console.log(formatChecks(checks));
  if (checks.some((c) => !c.pass)) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'solution_pack_acceptance_failed', outcome: 'failure',
        error_class: (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 300) } }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
