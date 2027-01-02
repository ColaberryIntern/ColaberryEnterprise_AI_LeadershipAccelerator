/**
 * Mint the standing codes that land on a Solution Pack (SP1.3), e.g. INS01..INS30 for the insurance flyer test.
 *
 * Input: the outreach list, a JSON array of rows { "code": "INS07", "name": "<agency>", "city": "...", ... }; only
 * code, name and city are read. The real list names real businesses: keep it OUT of the repo and copy it onto the
 * host only to run this (synthetic example: services/solutionPacks/__fixtures__/insurance.agencies.example.json).
 * Each row becomes one field_lead_sources row (kind walk, name "INS07 <agency>", city, solution_pack_id set, a
 * generated QR code) whose QR opens /solutions/<pack>?s=<code>. Rules and idempotency:
 * services/solutionPacks/packSourceMinting.ts (by slug pack-<pack>-<ref>; a rerun creates 0; conflicts never change).
 *
 * Dry run by default: prints the plan (create / exists / conflict), writes nothing. --apply writes.
 * Run (inside the backend container, after the pack is seeded):
 *   node dist/scripts/mintSolutionPackSources.js /path/to/list.json --pack insurance            # dry run
 *   node dist/scripts/mintSolutionPackSources.js /path/to/list.json --pack insurance --apply
 */
import fs from 'fs';
import { sequelize } from '../config/database';
import { sequelizeLeadSourceStore } from '../services/synapseConnect/leadSourceStore';
import { sequelizePackStore } from '../services/solutionPacks/packStore';
import { applyMint, planMint, type MintDeps, type MintPlan } from '../services/solutionPacks/packSourceMinting';
import { packUrl } from '../services/solutionPacks/packUrls';

export function formatPlan(plan: MintPlan, apply: boolean): string {
  const count = (a: string) => plan.rows.filter((r) => r.action === a).length;
  const lines = [`=== Solution Pack codes for ${plan.packSlug} (${apply ? 'APPLY' : 'DRY RUN, nothing written'}) ===`];
  for (const r of plan.rows) lines.push(`  ${r.action.padEnd(9)} ${(r.code || '(generated)').padEnd(12)} ${r.name}${r.city ? `, ${r.city}` : ''}${r.reason ? `  [${r.reason}]` : ''}${r.code ? `  ${packUrl(plan.packSlug, r.code)}` : ''}`);
  lines.push(`create ${count('create')}, exists ${count('exists')}, conflict ${count('conflict')}`);
  return lines.join('\n');
}

export interface MintArgs { file: string; pack: string; apply: boolean }

export function parseMintArgs(argv: string[]): MintArgs {
  const apply = argv.includes('--apply');
  const at = argv.indexOf('--pack');
  const pack = at >= 0 ? argv[at + 1] : 'insurance';
  const rest = argv.filter((a, i) => a !== '--apply' && i !== at && (at < 0 || i !== at + 1));
  if (rest.length !== 1 || !pack) throw new Error('Usage: mintSolutionPackSources <list.json> [--pack <slug>] [--apply]');
  return { file: rest[0], pack, apply };
}

export async function runMint(args: MintArgs, deps: MintDeps, read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8')): Promise<{ text: string; created: number }> {
  const { file, pack, apply } = args;
  const plan = await planMint(JSON.parse(read(file)), pack, deps);
  if (!apply) return { text: formatPlan(plan, false), created: 0 };
  const { created } = await applyMint(plan, deps);
  return { text: `${formatPlan(plan, true)}\ncreated ${created.length}`, created: created.length };
}

async function main(): Promise<void> {
  const started = Date.now();
  const args = parseMintArgs(process.argv.slice(2));
  const apply = args.apply;
  const r = await runMint(args, { sources: sequelizeLeadSourceStore, packs: sequelizePackStore });
  console.log(r.text);
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'synapse-connect', event: 'solution_pack_codes_minted', outcome: 'success',
    duration_ms: Date.now() - started, context: { apply, created: r.created } }));
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'solution_pack_codes_mint_failed', outcome: 'failure',
        error_class: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError', context: { message: (err as Error)?.message?.slice(0, 300) } }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
