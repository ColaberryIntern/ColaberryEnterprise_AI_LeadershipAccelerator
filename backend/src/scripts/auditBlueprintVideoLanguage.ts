/**
 * Sweep every curriculum blueprint's generated plan for a non-English video.
 *
 * WHY THIS EXISTS (RI-14)
 * A Tamil-language video was published into Week 4 as English coverage. It was
 * found by hand, removed by hand, and nobody checked the other eleven weeks. The
 * report named one video, so the fix addressed one video — and wiring the same
 * detector into the health classifier's live 150-row corpus immediately turned
 * up a SECOND one still published (`2GgFteJosg8`, a CJK-named channel). One
 * hand-found instance is evidence of a class, not a list.
 *
 * So this is the sweep: every week, every blueprint, every entry in
 * `generated_plan`, checked with the same `intel/languageGuard` the curation
 * path now calls at selection time. The guard upstream stops NEW ones; this
 * finds what is already there.
 *
 * READ-ONLY. Writes nothing, removes nothing. Removing a video is a curriculum
 * judgment — the video may be excellent and simply mis-filed, or it may be the
 * only coverage a gap has — so a human decides. This script's job is to make
 * the list exist.
 *
 * Written in TypeScript, not plain JS, on purpose: backend/tsconfig.json has no
 * `allowJs`, so a .js file under src/scripts never reaches dist/ and cannot be
 * run in the container at all.
 *
 * Run inside the backend container:
 *   docker exec accelerator-backend node /app/dist/scripts/auditBlueprintVideoLanguage.js
 *   docker exec accelerator-backend node /app/dist/scripts/auditBlueprintVideoLanguage.js --json
 * Or from source: `npx ts-node src/scripts/auditBlueprintVideoLanguage.ts`
 *
 * Exit codes: 0 = nothing suspected, 1 = at least one suspected entry (so a
 * scheduled run can surface it), 2 = the sweep could not run (DB unreachable).
 * Exit 1 means "a human should look", never "something is broken".
 */
import { sequelize } from '../config/database';
import { isLikelyNonEnglishText } from '../services/intel/languageGuard';

const asJson = process.argv.includes('--json');

function log(...args: unknown[]): void {
  if (!asJson) console.log(...args);
}

export interface SuspectEntry {
  program_id: string;
  week: number | null;
  /** Index within generated_plan.cards, so a human can find the exact entry. */
  card_index: number;
  title: string | null;
  channel: string | null;
  video_url: string | null;
  /** Which field tripped the guard — the title, the channel, or both. */
  tripped_on: Array<'title' | 'channel'>;
}

export interface BlueprintRow {
  program_id: string;
  week: number | null;
  generated_plan: any;
}

/**
 * PURE — every suspected entry in one blueprint row. No I/O, so the whole
 * decision is unit-testable without a database.
 *
 * Shape-tolerant by design: `generated_plan` is a JSONB blob written by several
 * generators over time, so a row whose plan is null, a string, an array, or an
 * object without `cards` contributes nothing rather than throwing. A sweep that
 * dies on one malformed row reports nothing about the other eleven weeks.
 */
export function suspectsInBlueprint(row: BlueprintRow): SuspectEntry[] {
  const plan = row?.generated_plan;
  const cards = plan && typeof plan === 'object' && Array.isArray(plan.cards) ? plan.cards : [];
  const out: SuspectEntry[] = [];

  cards.forEach((card: any, card_index: number) => {
    if (!card || typeof card !== 'object') return;

    // Titles and channels live under several keys depending on which generator
    // wrote the entry. Read them all rather than assuming one shape.
    const title = firstString(card.title, card.video_title, card.name);
    const channel = firstString(card.channel, card.subtitle, card.channel_title);
    const video_url = firstString(card.video_url, card.url, card.video?.url);

    // Only video-bearing entries are in scope. A reading or a lab has a title
    // too, and its language is not this sweep's business.
    if (!video_url) return;

    const tripped: Array<'title' | 'channel'> = [];
    if (isLikelyNonEnglishText(title)) tripped.push('title');
    if (isLikelyNonEnglishText(channel)) tripped.push('channel');
    if (!tripped.length) return;

    out.push({
      program_id: row.program_id,
      week: row.week ?? null,
      card_index,
      title,
      channel,
      video_url,
      tripped_on: tripped,
    });
  });

  return out;
}

function firstString(...vals: unknown[]): string | null {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** PURE — the human-readable report, separated so the formatting is testable. */
export function formatReport(suspects: SuspectEntry[], blueprintCount: number): string {
  if (!suspects.length) {
    return `No non-English video entries suspected across ${blueprintCount} blueprint(s).`;
  }
  const lines = [
    `${suspects.length} suspected non-English video entr${suspects.length === 1 ? 'y' : 'ies'} `
    + `across ${blueprintCount} blueprint(s).`,
    'Read-only: nothing was changed. A curriculum owner decides whether each one stays.',
    '',
  ];
  const byWeek = new Map<string, SuspectEntry[]>();
  suspects.forEach((s) => {
    const key = s.week === null ? 'week unknown' : `week ${s.week}`;
    byWeek.set(key, [...(byWeek.get(key) || []), s]);
  });
  [...byWeek.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'en'))
    .forEach(([week, rows]) => {
      lines.push(`${week}:`);
      rows.forEach((s) => {
        lines.push(`  [card ${s.card_index}] tripped on ${s.tripped_on.join(' + ')}`);
        lines.push(`      title:   ${s.title ?? '(none)'}`);
        lines.push(`      channel: ${s.channel ?? '(none)'}`);
        lines.push(`      url:     ${s.video_url ?? '(none)'}`);
      });
      lines.push('');
    });
  return lines.join('\n');
}

async function main(): Promise<number> {
  let rows: BlueprintRow[];
  try {
    const [found] = await sequelize.query(
      'SELECT program_id, week, generated_plan FROM curriculum_blueprints ORDER BY week ASC',
    );
    rows = found as BlueprintRow[];
  } catch (e: any) {
    // Exit 2, not 1: "could not look" must never read as "looked and found
    // nothing", and must never read as a content failure either.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'curriculum-audit',
      event: 'blueprint_language_sweep_failed',
      outcome: 'failure',
      error_class: e?.name || 'Error',
      context: { reason: e?.message || 'unknown' },
    }));
    return 2;
  }

  const suspects = rows.flatMap((r) => suspectsInBlueprint(r));

  if (asJson) {
    console.log(JSON.stringify({ blueprint_count: rows.length, suspects }, null, 2));
  } else {
    log(formatReport(suspects, rows.length));
  }

  return suspects.length ? 1 : 0;
}

/* istanbul ignore next — entry point; the logic above is what the tests cover. */
if (require.main === module) {
  main()
    .then(async (code) => { await sequelize.close().catch(() => {}); process.exit(code); })
    .catch(async (e) => {
      console.error(e);
      await sequelize.close().catch(() => {});
      process.exit(2);
    });
}
