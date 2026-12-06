/**
 * Reinstate the six people the inbound opt-out parser suppressed by mistake.
 *
 *   npx ts-node src/scripts/reinstateMisfiredUnsubscribes.ts            # DRY RUN, writes nothing
 *   npx ts-node src/scripts/reinstateMisfiredUnsubscribes.ts --apply    # writes
 *
 * The roster, the evidence for each verdict, and the refusal rules live in
 * `services/unsubscribe/misfiredUnsubscribeRoster.ts`. This file is only the runner, so the
 * judgement can be read and tested without a database.
 *
 * ---------------------------------------------------------------------------------------------
 * WHAT IT WRITES, AND WHAT IT DELIBERATELY DOES NOT
 * ---------------------------------------------------------------------------------------------
 *
 * An email opt-out writes in five places. This undoes three of them and leaves two alone on
 * purpose:
 *
 *   WRITES  1. `unsubscribe_events.withdrawn_at/_reason/_by` on the misfiring rows. The rows STAY.
 *              Deleting them would erase the evidence of the mistake in order to correct it, on a
 *              compliance audit table. Suppression checks skip withdrawn rows.
 *   WRITES  2. `leads.status`, from 'unsubscribed' back to the value recovered from the lead's last
 *              `status_change` row in `activities` -- an evidenced value, not a guessed one.
 *   WRITES  3. a NEW `consent_records` row with status 'granted'. Append-only: `getCurrentConsent`
 *              reads the newest row by `captured_at`, so nothing has to be deleted or updated.
 *              Basis `cold_b2b_opt_out`, which is what `evaluateConsent` already returns for US
 *              B2B email with no record -- i.e. exactly the pre-misfire state, and NOT a claim
 *              that these people gave express consent. Email channel only, so nothing here can
 *              unlock SMS or voice, which require an express basis.
 *   LEAVES  4. `campaign_leads.lifecycle_status = 'dnd'`. The prior value is not recoverable, and
 *              re-enrolling somebody in a July campaign is a new marketing decision rather than an
 *              undo. New enrollments create new rows and are unaffected.
 *   LEAVES  5. the `DND` tag `syncOptOutToGhl` wrote into GoHighLevel for leads 252 and 4442.
 *              Clearing it is an outbound write to an external CRM and is its own decision. It is
 *              REPORTED at the end of the run so it cannot be forgotten silently.
 *
 * ---------------------------------------------------------------------------------------------
 * FAILURE PATH (CLAUDE.md Failure-First Design)
 * ---------------------------------------------------------------------------------------------
 *
 * 1. What if it fails? Each lead is one transaction, so a lead is either fully reinstated or not
 *    touched. A crash mid-run leaves earlier leads done and later ones untouched, which is a safe
 *    state because the script is idempotent and can simply be re-run.
 * 2. Retries? None automatic. It is a human-run correction, not a job. Re-running is the retry.
 * 3. Recovery if it keeps failing? Nothing has been half-applied, so the recovery is to read the
 *    printed table and escalate. No dead-letter path is needed.
 * 4. Handled: a lead already reinstated, a row already withdrawn, a lead whose status is no longer
 *    'unsubscribed', a roster entry with no matching rows, a roster entry whose stored text
 *    contains real opt-out language. NOT handled: a lead row that has been deleted outright
 *    (reported as `no_lead` and skipped), and anything outside this database.
 *
 * IDEMPOTENCY. Every write is conditional on the thing not already being done:
 * withdrawals only where `withdrawn_at IS NULL`; the status update only where the status is still
 * 'unsubscribed'; the consent grant only when the newest row is not already this correction's. A
 * second run reports six leads, zero changes.
 *
 * SAFETY REFUSAL. Before writing anything, every roster row is checked against
 * `rejectWithdrawal`. If any row's own stored text contains real opt-out language, the whole run
 * aborts without writing. That is the control which stops this script from reinstating somebody
 * who genuinely opted out, if a lead were ever added to the roster in error.
 */
import { Op, Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { Lead, UnsubscribeEvent } from '../models';
// ConsentRecord is deliberately NOT in the models barrel (see models/ConsentRecord.ts), so it is
// imported from its own module rather than added to the barrel as a side effect of this change.
import ConsentRecord from '../models/ConsentRecord';
import { recordConsent } from '../services/consentService';
import {
  MISFIRED_UNSUBSCRIBES,
  DELIBERATELY_LEFT_SUPPRESSED,
  REINSTATEMENT_SOURCE,
  REINSTATEMENT_ACTOR,
  MISFIRE_CHANNEL,
  rejectWithdrawal,
  triggerText,
  type MisfiredUnsubscribe,
  type RowRejection,
} from '../services/unsubscribe/misfiredUnsubscribeRoster';

const APPLY = process.argv.includes('--apply');

interface LeadOutcome {
  leadId: number;
  who: string;
  rowsWithdrawn: number;
  rowsAlreadyWithdrawn: number;
  statusChanged: string | null;
  consentGranted: boolean;
  skipped: string[];
  note: string;
}

/** Rows on this lead that the roster says are the parser's, plus why any were rejected. */
async function inspectRows(leadId: number) {
  const rows = await UnsubscribeEvent.findAll({ where: { lead_id: leadId } });
  const withdrawable: UnsubscribeEvent[] = [];
  const rejected: { id: string; why: RowRejection }[] = [];
  for (const r of rows) {
    const why = rejectWithdrawal({
      leadId,
      source: r.source ?? null,
      reason: r.reason ?? null,
      withdrawnAt: r.withdrawn_at ?? null,
    });
    if (why === null) withdrawable.push(r);
    else rejected.push({ id: String(r.id), why });
  }
  return { rows, withdrawable, rejected };
}

/**
 * The hard stop. Runs over every roster lead BEFORE any write, and returns the rows whose own
 * stored text means the person really did ask to be left alone.
 */
async function findRealOptOutsOnRoster(): Promise<{ leadId: number; text: string }[]> {
  const offenders: { leadId: number; text: string }[] = [];
  for (const m of MISFIRED_UNSUBSCRIBES) {
    const { rejected, rows } = await inspectRows(m.leadId);
    if (rejected.some((r) => r.why === 'contains_real_opt_out')) {
      const bad = rows.find(
        (r) =>
          rejectWithdrawal({
            leadId: m.leadId,
            source: r.source ?? null,
            reason: r.reason ?? null,
            withdrawnAt: r.withdrawn_at ?? null,
          }) === 'contains_real_opt_out',
      );
      offenders.push({ leadId: m.leadId, text: triggerText(bad?.reason ?? null) ?? '(unreadable)' });
    }
  }
  return offenders;
}

async function reinstateOne(m: MisfiredUnsubscribe, tx: Transaction): Promise<LeadOutcome> {
  const out: LeadOutcome = {
    leadId: m.leadId,
    who: m.who,
    rowsWithdrawn: 0,
    rowsAlreadyWithdrawn: 0,
    statusChanged: null,
    consentGranted: false,
    skipped: [],
    note: '',
  };

  const { withdrawable, rejected } = await inspectRows(m.leadId);
  out.rowsAlreadyWithdrawn = rejected.filter((r) => r.why === 'already_withdrawn').length;
  for (const r of rejected) {
    if (r.why !== 'already_withdrawn') out.skipped.push(`${r.id.slice(0, 8)}:${r.why}`);
  }

  // 1. Withdraw the misfiring audit rows. Conditional on withdrawn_at IS NULL, so a re-run is a
  //    no-op rather than a second withdrawal with a fresh timestamp.
  if (withdrawable.length && APPLY) {
    const [n] = await UnsubscribeEvent.update(
      {
        withdrawn_at: new Date(),
        withdrawn_reason: `Parser misfire, reviewed 2026-12-06: ${m.why}`,
        withdrawn_by: REINSTATEMENT_ACTOR,
      } as any,
      {
        where: { id: { [Op.in]: withdrawable.map((r) => r.id) }, withdrawn_at: null },
        transaction: tx,
      },
    );
    out.rowsWithdrawn = n;
  } else {
    out.rowsWithdrawn = withdrawable.length;
  }

  // 2. Restore the lead status, only if it is still the one the opt-out wrote.
  const lead = await Lead.findByPk(m.leadId, { attributes: ['id', 'status'], transaction: tx });
  if (!lead) {
    out.note = 'no_lead';
    return out;
  }
  if ((lead as any).status === 'unsubscribed') {
    if (APPLY) {
      await Lead.update({ status: m.restoreStatus } as any, {
        where: { id: m.leadId, status: 'unsubscribed' },
        transaction: tx,
      });
    }
    out.statusChanged = `unsubscribed -> ${m.restoreStatus}`;
  } else {
    out.statusChanged = null;
    out.skipped.push(`status_already_${(lead as any).status}`);
  }

  // 3. Append a granted consent row, unless this correction already did.
  const newest = await ConsentRecord.findOne({
    where: { subject_type: 'lead', subject_id: String(m.leadId), channel: MISFIRE_CHANNEL },
    order: [['captured_at', 'DESC']],
    transaction: tx,
  });
  const alreadyOurs = newest && (newest as any).source === REINSTATEMENT_SOURCE;
  if (alreadyOurs) {
    out.skipped.push('consent_already_reinstated');
  } else {
    if (APPLY) {
      await recordConsent({
        subjectType: 'lead',
        subjectId: String(m.leadId),
        channel: 'email',
        status: 'granted',
        // NOT a claim of express consent. This is the basis `evaluateConsent` already returns for
        // US B2B email with no record, i.e. the state this person was in before the misfire.
        basis: 'cold_b2b_opt_out',
        jurisdiction: 'US',
        source: REINSTATEMENT_SOURCE,
        evidence: {
          correction: 'inbound opt-out parser misfire, body surface',
          reviewed_on: '2026-12-06',
          they_wrote: m.wrote,
          why_not_an_opt_out: m.why,
          basecamp_todo: 10573814253,
        },
      });
    }
    out.consentGranted = true;
  }

  return out;
}

async function main() {
  console.log('');
  console.log(APPLY ? '=== REINSTATEMENT: APPLYING ===' : '=== REINSTATEMENT: DRY RUN, nothing is written ===');
  console.log('');

  console.log(`Roster: ${MISFIRED_UNSUBSCRIBES.length} leads wrongly suppressed by the inbound parser.`);
  console.log(`Deliberately left suppressed: ${DELIBERATELY_LEFT_SUPPRESSED.map((d) => d.leadId).join(', ')}`);
  for (const d of DELIBERATELY_LEFT_SUPPRESSED) {
    console.log(`  lead ${d.leadId}: "${d.wrote}" -- ${d.why}`);
  }
  console.log('');

  // THE HARD STOP, before any write.
  const offenders = await findRealOptOutsOnRoster();
  if (offenders.length) {
    console.error('REFUSING TO RUN. A roster lead\'s own words contain a real opt-out:');
    for (const o of offenders) console.error(`  lead ${o.leadId}: "${o.text}"`);
    console.error('Nothing was written. Fix the roster, do not weaken this check.');
    process.exitCode = 1;
    return;
  }
  console.log('Safety check passed: no roster lead\'s stored text contains opt-out language.');
  console.log('');

  const outcomes: LeadOutcome[] = [];
  for (const m of MISFIRED_UNSUBSCRIBES) {
    const tx = await sequelize.transaction();
    try {
      const o = await reinstateOne(m, tx);
      if (APPLY) await tx.commit();
      else await tx.rollback();
      outcomes.push(o);
    } catch (err: any) {
      await tx.rollback();
      console.error(`lead ${m.leadId}: FAILED, rolled back -- ${err?.message}`);
      outcomes.push({
        leadId: m.leadId,
        who: m.who,
        rowsWithdrawn: 0,
        rowsAlreadyWithdrawn: 0,
        statusChanged: null,
        consentGranted: false,
        skipped: ['transaction_failed'],
        note: err?.message ?? 'error',
      });
    }
  }

  console.log('lead   who       rows   status                     consent   notes');
  console.log('-----  --------  -----  -------------------------  --------  -----------------------------');
  for (const o of outcomes) {
    console.log(
      [
        String(o.leadId).padEnd(5),
        o.who.padEnd(8),
        String(o.rowsWithdrawn).padEnd(5),
        (o.statusChanged ?? '(unchanged)').padEnd(25),
        (o.consentGranted ? 'granted' : 'skipped').padEnd(8),
        [o.note, ...o.skipped].filter(Boolean).join(' '),
      ].join('  '),
    );
  }

  const totalRows = outcomes.reduce((a, o) => a + o.rowsWithdrawn, 0);
  console.log('');
  console.log(`${outcomes.length} leads, ${totalRows} audit rows withdrawn (rows kept, not deleted).`);
  console.log('');
  console.log('NOT done by this script, on purpose:');
  console.log('  - campaign_leads lifecycle_status stays dnd; re-enrolling is a new decision, not an undo.');
  console.log('  - leads 252 and 4442 still carry a DND tag in GoHighLevel from syncOptOutToGhl.');
  console.log('    Clearing it is an outbound write to an external CRM and needs its own approval.');
  console.log('');
  if (!APPLY) console.log('DRY RUN: nothing above was written. Re-run with --apply to write.');

  await sequelize.close();
}

main().catch(async (err) => {
  console.error('reinstateMisfiredUnsubscribes failed:', err?.message);
  process.exitCode = 1;
  try {
    await sequelize.close();
  } catch {
    /* already closed */
  }
});
