/**
 * Make an announcement card an EVERGREEN NOTICE — one card that appears in every week.
 *
 * WHY THIS EXISTS (RI-2, reach)
 * The Claude Academy migration notice reached Week 1 only. It has to reach every week. The
 * platform already has the mechanism for that and it is a FIELD, not a feature: `week: null`.
 * `todayFeedPlan.isWeekGated` treats a null week as exempt from every week gate, the intel
 * pipeline has shipped cards that way for months, and the admin UI even offers an "Unscheduled"
 * week tab. The Classroom reader was the missing half, fixed in `ClassroomPage.tsx` alongside
 * this script.
 *
 * So the reach change is DATA, and this is the deterministic, replayable way to apply it rather
 * than hand-editing a production row. It invents no copy: it re-homes a card that already holds
 * approved wording.
 *
 * WHAT IT DOES, exactly two things to one card:
 *   1. `week` -> null, so no week gate and no week tab can exclude it.
 *   2. `metadata.locked` -> true, the HARD lock in `cardContentService.ensureFreshContent`.
 *
 * STEP 2 IS NOT OPTIONAL, and it is the part that is easy to miss. Without it the notice is
 * regenerated over: `cardContentService.ts` forces `content.title = "This Week — <topic>"` for
 * every announcement it generates, and the soft `authored` flag that the admin UI stamps is
 * checked AFTER the roster reset, not before. A notice saved through the admin UI alone would
 * therefore be silently renamed. The admin UI does not set `locked`; this script does.
 *
 * WHY NOT TWELVE COPIES, one per week: `setupAnnouncementCards.refreshWeek` keeps the lowest-order
 * published announcement per (program, week) and archives the rest, so eleven of twelve would be
 * silently archived on its next run. One null-week card has no week for that script to match.
 *
 * DRY RUN BY DEFAULT. It reads, prints exactly what it would change, and exits. Writing takes an
 * explicit `--apply`, and `--apply` additionally requires `--i-know-this-writes`, so a copied
 * command line cannot write by accident. There is no environment assertion: it runs against
 * whatever database `config/database` is pointed at, and the two flags are what make choosing
 * that deliberate.
 *
 * IDEMPOTENT. A card that is already `week: null` + `locked: true` plans no change, so a second
 * run reports nothing to do. Safe to re-run by construction, not by luck.
 *
 * Usage (inside the backend container):
 *   node /app/dist/scripts/makeEvergreenNotice.js --list
 *   node /app/dist/scripts/makeEvergreenNotice.js --card=<uuid>
 *   node /app/dist/scripts/makeEvergreenNotice.js --card=<uuid> --apply --i-know-this-writes
 *
 * Exit codes: 0 = finished (listed, dry run, or applied), 1 = a guard refused or no card named,
 * 2 = could not run (no database, query failed).
 *
 * Written in TypeScript, not plain JS: backend/tsconfig.json has no `allowJs`, so a .js file under
 * src/scripts never reaches dist/ and cannot be run in the container at all.
 */
import { sequelize } from '../config/database';

export interface NoticeCardRow {
  id: string;
  title: string | null;
  week: number | null;
  type: string | null;
  visibility: string | null;
  program_id: string | null;
  metadata?: unknown;
}

export interface NoticePlan {
  /** What the run will do to the named card. */
  action: 'rehome' | 'lock_only' | 'unchanged' | 'not_found' | 'not_an_announcement';
  card: NoticeCardRow | null;
  /** True when `week` has to move to null. */
  clears_week: boolean;
  /** True when `metadata.locked` has to be set. */
  sets_lock: boolean;
  from_week: number | null;
}

/** PURE — is this metadata blob already hard-locked against regeneration? */
export function isLocked(metadata: unknown): boolean {
  return !!(metadata && typeof metadata === 'object' && (metadata as Record<string, unknown>).locked === true);
}

/**
 * PURE — what the run will do, decided from the row alone.
 *
 * The two conditions are independent on purpose: a card can already be at `week: null` and still
 * be missing the lock (exactly what the admin UI produces), and that case must still be repaired
 * rather than reported as "nothing to do".
 */
export function planNotice(card: NoticeCardRow | null | undefined): NoticePlan {
  if (!card || !card.id) {
    return { action: 'not_found', card: null, clears_week: false, sets_lock: false, from_week: null };
  }
  // Guard the type rather than trusting the operator's uuid. Re-homing a lesson to `week: null`
  // would quietly remove it from its week for every student, which is a much worse outcome than
  // refusing a typo.
  if (card.type !== 'announcement') {
    return { action: 'not_an_announcement', card, clears_week: false, sets_lock: false, from_week: card.week ?? null };
  }
  const clears_week = card.week !== null && card.week !== undefined;
  const sets_lock = !isLocked(card.metadata);
  const action: NoticePlan['action'] = clears_week ? 'rehome' : sets_lock ? 'lock_only' : 'unchanged';
  return { action, card, clears_week, sets_lock, from_week: card.week ?? null };
}

/**
 * PURE — what a given command line is allowed to do. Same shape as `backfillListStatus`'s guard,
 * deliberately: two scripts that write production rows should refuse in the same way, and an
 * operator should not have to remember two conventions.
 */
export function decideNoticeAction(argv: string[]): {
  cardId: string | null;
  list: boolean;
  action: 'list' | 'dry_run' | 'refused' | 'write';
  exitCode: number | null;
  message: string | null;
} {
  const args = Array.isArray(argv) ? argv : [];
  const cardArg = args.find((a) => a.startsWith('--card='));
  const cardId = cardArg ? cardArg.slice('--card='.length).trim() || null : null;
  const list = args.includes('--list');
  const wantsApply = args.includes('--apply');
  const confirmed = args.includes('--i-know-this-writes');

  if (list) return { cardId, list, action: 'list', exitCode: 0, message: null };
  if (!cardId) {
    return {
      cardId, list, action: 'refused', exitCode: 1,
      message: 'Name the card: --card=<uuid>. Use --list to see every evergreen notice already in place.',
    };
  }
  // Dry run is the DEFAULT, not a flag.
  if (!wantsApply) return { cardId, list, action: 'dry_run', exitCode: 0, message: null };
  if (!confirmed) {
    return {
      cardId, list, action: 'refused', exitCode: 1,
      message: 'Refusing to write: --apply also requires --i-know-this-writes.',
    };
  }
  return { cardId, list, action: 'write', exitCode: null, message: null };
}

/** PURE — the operator-facing report. */
export function formatNoticePlan(plan: NoticePlan, applied: boolean): string {
  const l: string[] = [];
  if (plan.action === 'not_found') return 'No card with that id. Nothing to do.';
  if (plan.action === 'not_an_announcement') {
    return `Refusing: card ${plan.card?.id} is type "${plan.card?.type}", not "announcement". `
      + 'Re-homing a lesson to week null would remove it from its week for every student.';
  }
  l.push(`Card:       ${plan.card?.id}`);
  l.push(`Title:      ${plan.card?.title ?? '(none)'}`);
  l.push(`Visibility: ${plan.card?.visibility ?? '(none)'}`);
  l.push('');
  if (plan.action === 'unchanged') {
    l.push('Already an evergreen notice: week is null and metadata.locked is true.');
    l.push('Nothing to do. (That is the idempotency check -- a second run should always say this.)');
    return l.join('\n');
  }
  l.push(applied ? 'APPLIED:' : 'DRY RUN -- nothing was written. Re-run with --apply --i-know-this-writes to write.');
  if (plan.clears_week) l.push(`  week            ${plan.from_week} -> null      (no week gate, shows in every week)`);
  if (plan.sets_lock) l.push('  metadata.locked (unset) -> true   (generation can never rename it)');
  if (!applied) {
    l.push('');
    l.push('To undo afterward:');
    l.push(`  UPDATE timeline_cards SET week = ${plan.from_week ?? 'NULL'} WHERE id = '${plan.card?.id}';`);
    l.push('  (and remove the "locked" key from metadata)');
  }
  return l.join('\n');
}

function logEvent(event: string, outcome: string, context: Record<string, unknown>): void {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'error' : 'info',
    service: 'timeline-notice',
    event,
    outcome,
    context,
  }));
}

/** Everything `main` touches outside itself, injectable so the write path is testable. */
export interface NoticeDeps {
  argv?: string[];
  query?: (sql: string, opts?: Record<string, unknown>) => Promise<any>;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export async function main(deps: NoticeDeps = {}): Promise<number> {
  const query = deps.query ?? ((sql: string, opts?: Record<string, unknown>) => sequelize.query(sql, opts as any));
  const log = deps.log ?? ((l: string) => console.log(l));
  const err = deps.error ?? ((l: string) => console.error(l));
  const decision = decideNoticeAction(deps.argv ?? process.argv.slice(2));

  if (decision.action === 'refused') {
    err(decision.message as string);
    return decision.exitCode as number;
  }

  if (decision.action === 'list') {
    try {
      const [rows] = await query(
        "SELECT id, title, week, type, visibility, program_id, metadata FROM timeline_cards "
        + "WHERE type = 'announcement' AND week IS NULL ORDER BY created_at ASC",
      );
      const list = (rows as NoticeCardRow[]) || [];
      if (!list.length) log('No evergreen notices in place (no announcement card has week IS NULL).');
      else {
        log(`${list.length} evergreen notice(s):`);
        // The lock is printed because a notice without it is the silent-rename case, and an
        // operator reading this list is exactly who needs to know.
        list.forEach((c) => log(`  ${c.id}  locked=${isLocked(c.metadata)}  ${c.visibility}  ${c.title ?? '(no title)'}`));
      }
      return 0;
    } catch (e: any) {
      logEvent('evergreen_notice_failed', 'failure', { error_class: e?.name || 'Error', reason: e?.message || 'unknown' });
      return 2;
    }
  }

  let card: NoticeCardRow | null = null;
  try {
    const [rows] = await query(
      'SELECT id, title, week, type, visibility, program_id, metadata FROM timeline_cards WHERE id = :id',
      { replacements: { id: decision.cardId } },
    );
    card = ((rows as NoticeCardRow[]) || [])[0] ?? null;
  } catch (e: any) {
    logEvent('evergreen_notice_failed', 'failure', { error_class: e?.name || 'Error', reason: e?.message || 'unknown' });
    return 2;
  }

  const plan = planNotice(card);
  if (plan.action === 'not_found' || plan.action === 'not_an_announcement') {
    err(formatNoticePlan(plan, false));
    return 1;
  }
  if (decision.action === 'dry_run' || plan.action === 'unchanged') {
    log(formatNoticePlan(plan, false));
    return 0;
  }

  try {
    // One statement, both fields, so the card is never half-migrated. `jsonb_set` with
    // `create_missing = true` adds the key without disturbing anything else in the blob --
    // rewriting the whole metadata object from a read would race any concurrent admin save.
    await query(
      "UPDATE timeline_cards SET week = NULL, "
      + "metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{locked}', 'true'::jsonb, true), "
      + 'updated_at = NOW() WHERE id = :id',
      { replacements: { id: decision.cardId } },
    );
  } catch (e: any) {
    logEvent('evergreen_notice_failed', 'failure', {
      card_id: decision.cardId, error_class: e?.name || 'Error', reason: e?.message || 'unknown',
    });
    err(`Write failed: ${e?.message || 'unknown'}. Nothing else was touched.`);
    return 2;
  }

  log(formatNoticePlan(plan, true));
  logEvent('evergreen_notice_applied', 'success', {
    card_id: plan.card?.id, from_week: plan.from_week, cleared_week: plan.clears_week, set_lock: plan.sets_lock,
  });
  return 0;
}

/* istanbul ignore next -- entry point; the pure functions above are what the tests cover. */
if (require.main === module) {
  main()
    .then(async (code) => { await sequelize.close().catch(() => {}); process.exit(code); })
    .catch(async (e) => {
      console.error(e);
      await sequelize.close().catch(() => {});
      process.exit(2);
    });
}
