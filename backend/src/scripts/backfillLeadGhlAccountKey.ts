/**
 * Record which GoHighLevel sub-account each EXISTING contact id lives in.
 *
 * Fills `leads.ghl_account_key` for rows that already carry a `ghl_contact_id` and predate that
 * column. Dry run by default; `--apply` writes.
 *
 * WHY A FROZEN MAP RATHER THAN THE LIVE SETTING. The whole point of the column is that routing
 * policy moves while a contact does not. Reading today's `ghl_account_routes` would reproduce
 * exactly the bug it exists to fix: on 2026-12-08 the `alumni` group was repointed to School of
 * Data Analytics, so a live-map backfill would claim 5,481 contacts are in School when every one
 * of them is in Agent Cory AI. The map below is the map as it stood in production immediately
 * BEFORE that change, read on 2026-12-08, and it is frozen on purpose. Editing it later to match
 * a newer routing decision would be a mistake, not an update.
 *
 * WHY THE SOURCE GROUP IS ENOUGH. Brand routing shipped on 2026-12-07 and `ghl_brand_routes` has
 * never held a row, and the sync skips the brand read entirely while that map is empty. So every
 * contact id in the table was written by source-group routing. There is no brand-routed contact to
 * get wrong.
 *
 * IDEMPOTENT. Only rows with a contact id AND a null account key are considered, and the write is
 * scoped to those same rows, so a second run reports zero and writes nothing. Safe to re-run after
 * a partial failure: rows already filled are simply no longer candidates.
 *
 * Run on prod AFTER the migration, dry run first:
 *   docker exec accelerator-backend node dist/scripts/backfillLeadGhlAccountKey.js
 *   docker exec accelerator-backend node dist/scripts/backfillLeadGhlAccountKey.js --apply
 */
import { Op } from 'sequelize';
import { sequelize } from '../config/database';
import Lead from '../models/Lead';
import { groupForSource } from '../services/leads/leadSourceGroups';
import { DEFAULT_ACCOUNT } from '../services/ghl/ghlCredentials';

/**
 * `ghl_account_routes` as production held it on 2026-12-08, before the `alumni` key was added.
 * Frozen deliberately. See the header.
 */
const ROUTES_AS_WRITTEN: Readonly<Record<string, string>> = Object.freeze({
  apollo: 'cora',
  advisor: 'cora',
  ai_pilot: 'cora',
  open_house: 'school_of_data_analytics',
  colaberry_ai: 'cora',
  worldoftaxonomy: 'cora',
  training_colaberry: 'school_of_data_analytics',
  trustbeforeintelligence: 'cora',
});

/** A contact id shaped like GHL's, matching the link resolver's own guard. */
const CONTACT_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function accountAsWritten(source: string | null | undefined): string {
  return ROUTES_AS_WRITTEN[groupForSource(source)] || DEFAULT_ACCOUNT;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');

  const candidates = await Lead.findAll({
    where: { ghl_contact_id: { [Op.ne]: null }, ghl_account_key: null },
    attributes: ['id', 'source', 'ghl_contact_id'],
  });

  const byAccount = new Map<string, number[]>();
  let skippedMalformed = 0;
  for (const lead of candidates) {
    if (!lead.ghl_contact_id || !CONTACT_ID.test(lead.ghl_contact_id)) {
      // A contact id we would refuse to build a link from is one we cannot honestly place either.
      skippedMalformed += 1;
      continue;
    }
    const account = accountAsWritten(lead.source);
    if (!byAccount.has(account)) byAccount.set(account, []);
    byAccount.get(account)!.push(lead.id);
  }

  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${candidates.length} lead(s) carry a contact id and no account key`);
  for (const [account, ids] of [...byAccount].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${account.padEnd(26)} ${ids.length}`);
  }
  if (skippedMalformed) console.log(`  (skipped, unusable contact id)  ${skippedMalformed}`);

  if (!apply) {
    console.log('\nNothing written. Re-run with --apply to write.');
    return;
  }

  let written = 0;
  for (const [account, ids] of byAccount) {
    // Scoped to rows that are STILL unset, so a concurrent writer cannot be overwritten.
    const [count] = await Lead.update(
      { ghl_account_key: account },
      { where: { id: { [Op.in]: ids }, ghl_account_key: null } },
    );
    console.log(`  wrote ${count} row(s) as ${account}`);
    written += count;
  }
  console.log(`\nWrote ${written} row(s).`);

  const remaining = await Lead.count({ where: { ghl_contact_id: { [Op.ne]: null }, ghl_account_key: null } });
  console.log(`Still unrecorded (expected to equal the skipped count above): ${remaining}`);
}

if (require.main === module) {
  main()
    .then(() => sequelize.close())
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('[backfillLeadGhlAccountKey] failed:', error?.message || error);
      sequelize.close().finally(() => process.exit(1));
    });
}
