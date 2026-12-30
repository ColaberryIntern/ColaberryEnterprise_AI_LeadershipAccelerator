/**
 * Load one Solution Pack record from a JSON file into solution_packs (SP1.1), idempotent by slug.
 *
 * The real pack content (prompt, FAQs, flyer copy, the price line) is written by the Revenue Tracker tab and lives
 * OUTSIDE this public repo; this script is how it reaches production. The repo holds only a draft example
 * (services/solutionPacks/__fixtures__/insurance.draft.example.json). The file is validated whole against
 * packSchema.SOLUTION_PACK first: a malformed pack prints every issue and writes nothing.
 *
 * Dry run by default: prints created / updated (with the fields that change) / unchanged, writes nothing.
 * --apply writes. A second --apply with the same file reports "unchanged" and writes nothing.
 *
 * Run (inside the backend container, after the deploy that adds the table):
 *   node dist/scripts/seedSolutionPack.js /path/to/pack-insurance.json            # dry run
 *   node dist/scripts/seedSolutionPack.js /path/to/pack-insurance.json --apply
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import { planUpsert, upsertPack, defaultPackDeps, type PackDeps } from '../services/solutionPacks/packService';

export interface SeedArgs { file: string; apply: boolean }

export function parseSeedArgs(argv: readonly string[]): SeedArgs {
  const apply = argv.includes('--apply');
  const rest = argv.filter((a) => a !== '--apply');
  if (rest.length !== 1 || rest[0].startsWith('--')) throw new Error('Usage: seedSolutionPack <pack.json> [--apply]');
  return { file: rest[0], apply };
}

export async function runSeed(args: SeedArgs, deps: PackDeps = defaultPackDeps, read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8')): Promise<string> {
  const raw: unknown = JSON.parse(read(args.file));
  if (!args.apply) {
    const plan = await planUpsert(raw, deps);
    return `DRY RUN (nothing written): ${plan.pack.slug} would be ${plan.outcome}${plan.changed.length && plan.outcome === 'updated' ? ` (${plan.changed.join(', ')})` : ''}; status ${plan.pack.status}`;
  }
  const done = await upsertPack(raw, deps);
  return `APPLIED: ${(raw as { slug?: string }).slug} ${done.outcome}${done.changed.length && done.outcome === 'updated' ? ` (${done.changed.join(', ')})` : ''}`;
}

async function main(): Promise<void> {
  const started = Date.now();
  const args = parseSeedArgs(process.argv.slice(2));
  const line = await runSeed(args);
  console.log(line);
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'synapse-connect', event: 'solution_pack_seeded', outcome: 'success',
    duration_ms: Date.now() - started, context: { apply: args.apply, result: line.slice(0, 200) } }));
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      const issues = (err as { issues?: string[] }).issues;
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'solution_pack_seed_failed', outcome: 'failure',
        error_class: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 300), ...(issues ? { issues } : {}) } }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
