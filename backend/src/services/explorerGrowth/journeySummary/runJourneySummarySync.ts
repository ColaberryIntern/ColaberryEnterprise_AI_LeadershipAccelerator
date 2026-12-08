/**
 * The daily pass that refreshes every Explorer contact's journey card (T208).
 *
 * Runs before 06:37 Central because that is when the Explorer call queue is
 * built and Rose and Taiwo read the card before dialing (Kes, 2026-11-25).
 *
 * THE CANARY IS THE POINT OF THIS FILE. A GHL write to a field that does not
 * exist in the destination sub-account returns HTTP 200 and stores nothing. A
 * pass that reported "952 written" on the strength of 952 such responses would
 * be worse than a pass that failed, because it would look like the feature was
 * working. So the first successful write to EACH SUB-ACCOUNT is read back, and
 * the run aborts if the value is not there.
 *
 * ── WHY PER SUB-ACCOUNT AND NOT PER RUN (changed 2026-11-30) ────────────────
 *
 * It was one canary per run, and that was a gap rather than a saving. A GHL v1
 * key is per sub-account, so one pass writes to as many sub-accounts as
 * `ghl_account_routes` names, and the journey field has to exist in each of
 * them separately. Verifying once proved the field existed wherever the FIRST
 * written lead happened to live and proved nothing about the rest, so a second
 * sub-account missing the field was silently unverifiable: every write there
 * would return 200, store nothing, and be counted as written.
 *
 * Measured on 2026-11-29, the default sub-account had 25 custom fields and not
 * the journey one, while School of Data Analytics had 96 and did. That was
 * caught by probing GHL by hand, which is exactly the check this canary is
 * supposed to make unnecessary.
 *
 * The cost stays proportionate: one extra read per DESTINATION, not per lead.
 * With today's routing that is a single extra call, the same as before.
 *
 * IDEMPOTENCY: the same input produces the same card, and a card is a whole
 * replacement rather than an append, so running this twice leaves the same end
 * state. It is not deduplicated against the stored value because the card
 * carries its own "As of <date>" line and therefore changes daily anyway; a
 * read-before-write would double the API calls to save nothing.
 */
import { randomUUID } from 'crypto';
import { composeJourneySummary } from './journeySummaryComposer';
import { loadJourneyTargets } from './journeySummaryData';
import { verifyWriteLanded, resolveWriteTarget, writeJourneySummary } from './journeySummaryWriter';

export interface SyncOptions {
  /** Compose everything, write nothing. */
  dryRun?: boolean;
  /** Stop after this many contacts. Omit for the whole pool. */
  limit?: number;
  now?: Date;
}

export interface SyncResult {
  correlationId: string;
  considered: number;
  written: number;
  /** Composed to nothing: no interest, no history, no signals, no next step. */
  emptyCards: number;
  skippedNoRoute: number;
  skippedNoField: number;
  failed: number;
  /** Set when the run stopped early because the canary did not land. */
  abortedReason: string | null;
  durationMs: number;
}

function log(event: string, correlationId: string, outcome: string, context: Record<string, unknown>) {
  // Structured, stdout, no PII: lead ids and counts only, never emails, names or
  // card bodies, and never a key.
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'error' : 'info',
    service: 'explorer-journey-summary',
    event,
    correlation_id: correlationId,
    outcome,
    context,
  }));
}

export async function runJourneySummarySync(options: SyncOptions = {}): Promise<SyncResult> {
  const correlationId = randomUUID();
  const startedAt = Date.now();
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;

  const result: SyncResult = {
    correlationId,
    considered: 0,
    written: 0,
    emptyCards: 0,
    skippedNoRoute: 0,
    skippedNoField: 0,
    failed: 0,
    abortedReason: null,
    durationMs: 0,
  };

  const all = await loadJourneyTargets(now);
  const targets = options.limit ? all.slice(0, options.limit) : all;
  log('sync_started', correlationId, 'success', {
    pool: all.length, considered: targets.length, dry_run: dryRun,
  });

  /** Destinations already proved to store a card, as `accountKey:field`. */
  const verifiedDestinations = new Set<string>();


  for (const target of targets) {
    result.considered += 1;
    const { text } = composeJourneySummary(target.input);

    if (!text) {
      result.emptyCards += 1;
      continue;
    }
    if (dryRun) continue;

    const outcome = await writeJourneySummary(
      target.ghlContactId,
      { id: target.leadId, source: target.leadSource },
      text,
    );

    if (outcome.status === 'skipped') {
      if (outcome.reason === 'no_route') result.skippedNoRoute += 1;
      else if (outcome.reason === 'no_field') result.skippedNoField += 1;
      else result.emptyCards += 1;
      continue;
    }

    if (outcome.status === 'failed') {
      result.failed += 1;
      log('write_failed', correlationId, 'failure', {
        lead_id: target.leadId, error_class: outcome.errorClass, detail: outcome.detail,
      });
      continue;
    }

    result.written += 1;

    /**
     * The canary: prove the first write to EACH DESTINATION actually persisted.
     *
     * The destination is the account and the field TOGETHER, because that pair is what
     * decides whether a write can land. Keying on the field alone would treat two
     * sub-accounts that happen to use the same field name as one destination, and
     * verifying one of them would wrongly vouch for the other.
     *
     * THE RESOLUTION IS PER LEAD, AND USED TO BE MEMOISED PER SOURCE.
     *
     * That memoisation was correct while a lead's destination was a function of its source
     * alone. Routing is now BRAND-FIRST, and a brand is a property of the LEAD: two leads
     * sharing the source `website` can belong to Colaberry Training and to AI Flotation, and
     * therefore to different sub-accounts. Caching on the source would have handed the second
     * brand's card to the first brand's CRM, which is precisely the silent cross-account write
     * this module's header exists to prevent.
     *
     * The cost is what the old comment warned about: roughly one resolution per written lead,
     * about 905 on today's pool, each reading a few settings and one indexed brand row. That is
     * accepted rather than engineered around. A pass that already takes about four minutes can
     * afford it, and a cache keyed on something that is no longer the routing key is not a
     * saving, it is a bug.
     *
     * `verifiedDestinations` is unchanged and still keys on the account AND the field together,
     * so the canary fires once per real destination however many leads resolve to it.
     */
    const r = await resolveWriteTarget({ id: target.leadId, source: target.leadSource });
    const dest = 'skip' in r
      ? null
      : { key: `${r.accountKey}:${r.field}`, accountKey: r.accountKey, field: r.field, credential: r.credential };

    if (dest !== null && !verifiedDestinations.has(dest.key)) {
      verifiedDestinations.add(dest.key);
      const landed = await verifyWriteLanded(target.ghlContactId, dest.field, text, dest.credential);

      if (!landed) {
        result.abortedReason = 'canary_write_did_not_persist';
        log('sync_aborted', correlationId, 'failure', {
          lead_id: target.leadId,
          // The account NAME, never the key. Naming the sub-account is the point: "a write
          // did not persist" sends somebody hunting, "it did not persist in THIS account"
          // is the answer.
          account: dest.accountKey,
          reason: 'the first write to this sub-account returned success but the value was '
            + 'not stored; the field is probably missing from it',
        });
        break;
      }
      log('canary_verified', correlationId, 'success', {
        lead_id: target.leadId,
        account: dest.accountKey,
        destinations_verified: verifiedDestinations.size,
      });
    }
  }

  result.durationMs = Date.now() - startedAt;
  log('sync_finished', correlationId, result.abortedReason ? 'partial' : 'success', {
    considered: result.considered,
    written: result.written,
    empty_cards: result.emptyCards,
    skipped_no_route: result.skippedNoRoute,
    skipped_no_field: result.skippedNoField,
    failed: result.failed,
    aborted_reason: result.abortedReason,
    duration_ms: result.durationMs,
  });
  return result;
}
