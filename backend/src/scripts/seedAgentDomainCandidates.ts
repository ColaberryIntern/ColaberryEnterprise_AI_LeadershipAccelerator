/**
 * Seed the `L0-CHOOSE` candidate list, which has been empty for every domain since the rung
 * shipped.
 *
 *   node dist/scripts/seedAgentDomainCandidates.js                      # dry run, the default
 *   node dist/scripts/seedAgentDomainCandidates.js --apply
 *   node dist/scripts/seedAgentDomainCandidates.js --apply --domain recruiting
 *
 * The decision — which four, and why those four — lives in
 * `services/agentDomain/candidateSeedPlan.ts`. Read that header first. This file is the I/O.
 *
 * ## WHY THIS IS A .ts AND NOT A .js, which matters more than it looks
 *
 * `tsc` compiles `.ts` and does not copy `.js`, so a hand-written `.js` under `src/scripts/` never
 * reaches `dist/` and is therefore ABSENT FROM THE PRODUCTION IMAGE. That is not hypothetical:
 * `provisionAgentDomainProjects.js` tells you in its own docblock to run it from `src/scripts/`,
 * and that path does not exist in the container — it had to be copied in by hand to run at all
 * (CC-20261201-h8m2). Same class of gap that once left the capability matrices out of the image.
 * Writing this as TypeScript means `docker exec ... node dist/scripts/seedAgentDomainCandidates.js`
 * simply works.
 *
 * ## What this writes, and what it refuses to
 *
 * Four rows per domain: a title taken from that domain's committed capability matrix,
 * `source: 'research'`, `product_state: 'unchecked'`. Nothing else. It sets no
 * `matched_feature_key` (the schema forbids one while unchecked), opens no change request, and
 * touches no story, project or person.
 *
 * It does NOT choose FOR the builder. The whole point of the rung is that they pick, and the
 * reason it was blocked is that the platform offered nothing to pick from.
 *
 * ## Idempotency
 *
 * `uniq_adcand_domain_title` is a real unique index on (domain_key, title), so the insert is
 * `ON CONFLICT DO NOTHING` and a re-run writes nothing. There is no generated id to collide on —
 * the column defaults to `gen_random_uuid()` — so the index IS the guarantee, and a second run is
 * the proof rather than an assumption.
 *
 * ## Every column gets its own bind placeholder
 *
 * `migrateAgentDomainAutonomyReleases.ts` records why at length: a statement sharing one
 * placeholder between a varchar column and a text column is refused by Postgres at parse, because
 * the parameter's type is deduced per use site — and worse, pinning the type elsewhere can make
 * the contradiction resolve and write into the wrong column silently. Every column below is
 * numbered separately even where two take the same kind of value.
 *
 * ## Failure path
 *
 * One domain, one transaction. A domain lands completely or not at all; domains are independent,
 * so a failure on one does not stop the others, and the exit code is non-zero if any failed with
 * the failures named.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import {
  planCandidatesForDomain,
  liveCapabilityTitle,
  CANDIDATES_PER_DOMAIN,
  type PlannedCandidate,
} from '../services/agentDomain/candidateSeedPlan';
import { AGENT_DOMAIN_KEYS } from '../services/agentDomain/agentDomainRegistry';

/** One row per column, deliberately — see the bind-parameter note in the header. */
export const CANDIDATE_INSERT_SQL = `
  INSERT INTO agent_domain_candidates
    (domain_key, title, source, source_note, product_state)
  VALUES
    ($1, $2, $3, $4, $5)
  ON CONFLICT (domain_key, title) DO NOTHING`;

export const CANDIDATE_COUNT_SQL = `
  SELECT domain_key, count(*)::int AS n
    FROM agent_domain_candidates
   GROUP BY domain_key`;

async function countsByDomain(): Promise<Record<string, number>> {
  const rows = await sequelize.query<{ domain_key: string; n: number }>(
    CANDIDATE_COUNT_SQL,
    { type: QueryTypes.SELECT },
  );
  return Object.fromEntries(rows.map((r) => [r.domain_key, Number(r.n)]));
}

async function seedOne(c: readonly PlannedCandidate[]): Promise<number> {
  let written = 0;
  await sequelize.transaction(async (tx) => {
    for (const row of c) {
      const [, meta] = await sequelize.query(CANDIDATE_INSERT_SQL, {
        bind: [row.domain_key, row.title, row.source, row.source_note, row.product_state],
        transaction: tx,
      });
      // rowCount is 0 when ON CONFLICT skipped it, which is the idempotent case.
      written += Number((meta as { rowCount?: number } | undefined)?.rowCount ?? 0);
    }
  });
  return written;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const only = process.argv.includes('--domain')
    ? process.argv[process.argv.indexOf('--domain') + 1]
    : null;
  const domains = only ? [only] : [...AGENT_DOMAIN_KEYS];
  if (only && !(AGENT_DOMAIN_KEYS as readonly string[]).includes(only)) {
    throw new Error(`'${only}' is not a domain key`);
  }

  const before = await countsByDomain();
  const failures: string[] = [];
  let planned = 0;
  let written = 0;

  console.log(`mode: ${apply ? 'APPLY' : 'DRY RUN'} · domains: ${domains.length}`);
  console.log('');

  for (const key of domains) {
    const rows = planCandidatesForDomain(key);
    planned += rows.length;
    const live = liveCapabilityTitle(key);
    console.log(`${key}  (have ${before[key] ?? 0}, offering ${rows.length})`);
    console.log(`    already in flight, NOT offered: ${live ?? '(none)'}`);
    for (const r of rows) console.log(`    - ${r.title}`);
    if (rows.length < CANDIDATES_PER_DOMAIN) {
      console.log(`    NOTE: only ${rows.length}; this matrix has fewer than ${CANDIDATES_PER_DOMAIN + 1} capabilities. Reported, not padded.`);
    }
    if (apply) {
      try {
        const n = await seedOne(rows);
        written += n;
        console.log(`    wrote ${n} (${rows.length - n} already present)`);
      } catch (err) {
        failures.push(key);
        console.error(`    FAILED: ${(err as Error).message}`);
      }
    }
    console.log('');
  }

  if (!apply) {
    console.log(`DRY RUN complete. ${planned} candidates planned, nothing written. Re-run with --apply.`);
    return;
  }

  const after = await countsByDomain();
  console.log('--- RESULT ---');
  for (const key of domains) {
    console.log(`${key.padEnd(20)} ${before[key] ?? 0} -> ${after[key] ?? 0}`);
  }
  console.log(JSON.stringify({ planned, written, failures }, null, 1));
  console.log('');
  console.log('Rollback: DELETE FROM agent_domain_candidates WHERE source = \'research\' AND product_state = \'unchecked\' AND proven_by_hand_at IS NULL AND screen_request_id IS NULL AND tool_request_id IS NULL;');
  console.log('  (scoped so a candidate a builder has since acted on is never deleted)');

  if (failures.length) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .then(() => sequelize.close())
    .catch(async (err) => {
      console.error(`seedAgentDomainCandidates failed: ${(err as Error).message}`);
      await sequelize.close();
      process.exit(1);
    });
}

export { main };
