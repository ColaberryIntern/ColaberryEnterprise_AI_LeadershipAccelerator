/**
 * Lock hand edits made to a Weekly Live session plan before WL9.6 existed, so a rebuild or a new plan keeps them.
 *
 * Ep 3 (Dec 7) was fixed by hand on 2026-12-01: its plan was edited in the database and its deck patched. A
 * Rebuild would keep the edited plan text but has no record of what Ali changed, so "Write a new plan" would
 * lose it. This compares the plan saved before the fix (the backup) with the plan now, saves every changed
 * field as a reviewed edit (WL9.6, so each one is locked), adds the topic graphic, and rebuilds the deck.
 *
 *   node dist/scripts/lockWeeklyLiveEdits.js --plan <uuid> --backup <file.json> [--graphic <file.svg> --alt "<text>"]
 *       Dry run: lists the fields it would lock and checks every rule. Saves nothing.
 *   ... --apply
 *       Saves the edits and locks through the same path as the Edit the plan button, and rebuilds the deck.
 *
 * The backup is the JSON the Ep 3 fix wrote ({ blueprint, ... }). Idempotent: a second run locks the same
 * fields with the same values and rebuilds the same deck. Recovery: the edits can be unlocked in Studio.
 */
import crypto from 'crypto';
import fs from 'fs';
import { checkGraphic, differingFields, editedBlueprint, type Edit } from '../services/weeklyLive/deck/blueprintEdits';
import type { SessionBlueprint } from '../services/weeklyLive/deck/deckBlueprint';

interface Args { plan: string; backup: string; graphic?: string; alt?: string; apply: boolean }

function parse(argv: string[]): Args | null {
  const at = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const plan = at('--plan'); const backup = at('--backup'); const graphic = at('--graphic'); const alt = at('--alt');
  if (!plan || !/^[0-9a-f-]{36}$/i.test(plan) || !backup || Boolean(graphic) !== Boolean(alt)) return null;
  return { plan, backup, graphic, alt, apply: argv.includes('--apply') };
}

async function main(): Promise<void> {
  const a = parse(process.argv.slice(2));
  if (!a) { console.error('usage: --plan <uuid> --backup <file.json> [--graphic <file.svg> --alt "<text>"] [--apply]'); process.exit(2); }
  const before = (JSON.parse(fs.readFileSync(a.backup, 'utf8')) as { blueprint?: SessionBlueprint }).blueprint;
  if (!before || !Array.isArray(before.slides)) throw Object.assign(new Error('the backup has no blueprint'), { name: 'ValidationError' });
  const { sequelize } = await import('../config/database');
  const deck = await import('../services/weeklyLive/deck/deckService');
  try {
    const now = await deck.blueprintForEdit(a.plan);
    const edits: Edit[] = differingFields(before, now.blueprint);
    if (a.graphic) edits.push({ path: 'graphic', value: checkGraphic({ svg: fs.readFileSync(a.graphic, 'utf8'), alt: a.alt }) });
    editedBlueprint(now.blueprint, edits); // every rule a written plan must pass; throws with the problems
    console.log(JSON.stringify({ plan: a.plan, fields: edits.length, paths: edits.map((e) => e.path), alreadyLocked: now.locked.length }, null, 1));
    if (!a.apply) { console.log('DRY RUN OK: every rule passes. Nothing saved.'); return; }
    const after = await deck.editDeck(a.plan, edits);
    const [s] = await sequelize.query<{ html: string }>(
      "SELECT kit_config_json->'customDeck'->>'html' AS html FROM live_sessions WHERE id = (SELECT live_session_id FROM weekly_live_plans WHERE id = :id)",
      { replacements: { id: a.plan }, type: (await import('sequelize')).QueryTypes.SELECT });
    console.log(JSON.stringify({ saved: true, locked: after.locked.length, notPlaced: after.notPlaced, deckSha: crypto.createHash('sha256').update(s?.html ?? '').digest('hex') }, null, 1));
  } finally {
    await sequelize.close();
  }
}

main().catch((e) => {
  const problems = (e as { problems?: string[] }).problems ?? [];
  console.error(`lock edits failed: ${e instanceof Error ? `${e.name}: ${e.message}` : 'Unknown'}${problems.length ? `\n${problems.join('\n')}` : ''}`);
  process.exit(1);
});
