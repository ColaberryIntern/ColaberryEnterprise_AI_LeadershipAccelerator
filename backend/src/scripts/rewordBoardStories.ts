/**
 * Bring existing story rows' wording in line with the generators (TB3.1/TB3.2, CC-20261130-u0st).
 *
 *   node dist/scripts/rewordBoardStories.js                                   # DRY RUN: counts per patch, writes nothing
 *   node dist/scripts/rewordBoardStories.js --apply --snapshot /tmp/rw.json   # snapshot every row it will change, then write
 *   node dist/scripts/rewordBoardStories.js --restore /tmp/rw.json            # put the snapshot back (only rows still ours)
 *
 * What it touches: `student_tasks.narrative` and `student_tasks.build`, only on rows whose text contains an OLD generator
 * sentence exactly (services/board/storySentencePatches.ts). Never story_id, verified_at, due_on, blocked_by, position,
 * status or acceptance. A hand-edited sentence does not match and is left alone.
 *
 * Failure path: the writes run in ONE transaction, so a failure leaves nothing half-applied. --apply refuses to run
 * without --snapshot, and writes the snapshot file BEFORE the transaction. --restore updates a row only if it still holds
 * exactly the text this script wrote, so a later edit by a person is never clobbered. Re-running --apply after success
 * finds 0 rows (idempotent). Exit code 1 on any error.
 */
import fs from 'fs';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../config/database';
import { SENTENCE_PATCHES, isHandEdited, patchText, type PatchColumn } from '../services/board/storySentencePatches';

interface Row { id: string; story_id: string | null; text: string | null }
interface Change { id: string; story_id: string | null; column: PatchColumn; before: string; after: string; applied: string[] }

/** A snapshot file is untrusted input to --restore: validated before any SQL is built from it. */
const Snapshot = z.object({ at: z.string(), changes: z.array(z.object({
  id: z.string().uuid(), story_id: z.string().nullable(), column: z.enum(['narrative', 'build']),
  before: z.string(), after: z.string(), applied: z.array(z.string()),
}).strict()) }).strict();
/** The only columns this script may name in SQL; every query checks against this before it is built. */
const COLUMNS: readonly PatchColumn[] = ['narrative', 'build'];
const col = (c: string): PatchColumn => { if (!COLUMNS.includes(c as PatchColumn)) throw new Error(`refusing column ${c}`); return c as PatchColumn; };

const arg = (name: string): string | null => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] ?? null : null; };

async function candidates(column: PatchColumn): Promise<Row[]> {
  const anchors = SENTENCE_PATCHES.filter((p) => p.column === column).map((p) => `%${p.anchor}%`);
  if (!anchors.length) return [];
  const where = anchors.map((_a, i) => `${column} ILIKE :a${i}`).join(' OR ');
  const replacements = Object.fromEntries(anchors.map((a, i) => [`a${i}`, a]));
  return sequelize.query<Row>(`SELECT id::text AS id, story_id, ${column} AS text FROM student_tasks WHERE ${where}`, { type: QueryTypes.SELECT, replacements });
}

/** Rows to change, plus rows that matched an anchor but whose sentence was edited by hand (left alone, reported). */
export async function plan(): Promise<Change[] & { handEdited?: number }> {
  const out: Change[] & { handEdited?: number } = [];
  let handEdited = 0;
  for (const column of COLUMNS) {
    for (const r of await candidates(column)) {
      const p = patchText(column, r.text);
      if (p.applied.length && p.text !== r.text) out.push({ id: r.id, story_id: r.story_id, column, before: r.text!, after: p.text!, applied: p.applied });
      else if (isHandEdited(column, r.text)) handEdited += 1; // already patched rows are done, not hand-edited
    }
  }
  out.handEdited = handEdited;
  return out;
}

function summary(changes: Change[]): Record<string, number> {
  const by: Record<string, number> = {};
  for (const c of changes) for (const a of c.applied) by[a] = (by[a] ?? 0) + 1;
  return by;
}

/** Writes the restore point FIRST (never over an existing file), then every change in one transaction. */
export async function apply(changes: Change[], snapshot: string): Promise<number> {
  if (!changes.length) return 0; // nothing to do: no snapshot, so a confirming re-run never replaces the real restore point
  fs.writeFileSync(snapshot, JSON.stringify({ at: new Date().toISOString(), changes }, null, 2), { flag: 'wx' });
  await sequelize.transaction(async (transaction) => {
    for (const c of changes) {
      const k = col(c.column);
      await sequelize.query(`UPDATE student_tasks SET ${k} = :after, updated_at = NOW() WHERE id = :id AND ${k} = :before`,
        { replacements: { id: c.id, after: c.after, before: c.before }, transaction });
    }
  });
  return changes.length;
}

/** Puts the snapshot back, only on rows that still hold exactly what --apply wrote (a later human edit is kept). */
export async function restore(file: string): Promise<number> {
  const { changes } = Snapshot.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  let n = 0;
  await sequelize.transaction(async (transaction) => {
    for (const c of changes) {
      const k = col(c.column);
      const [, meta] = await sequelize.query(`UPDATE student_tasks SET ${k} = :before, updated_at = NOW() WHERE id = :id AND ${k} = :after`,
        { replacements: { id: c.id, after: c.after, before: c.before }, transaction });
      n += Number((meta as { rowCount?: number } | undefined)?.rowCount ?? 0);
    }
  });
  return n;
}

async function main(): Promise<void> {
  const restoreFile = arg('--restore');
  if (restoreFile) { console.log(JSON.stringify({ mode: 'RESTORE', restored: await restore(restoreFile) })); return; }
  const changes = await plan();
  const out = { mode: process.argv.includes('--apply') ? 'APPLY' : 'DRY RUN', rows: changes.length, handEditedLeftAlone: changes.handEdited ?? 0, byPatch: summary(changes),
    sample: changes.slice(0, 5).map((c) => ({ story_id: c.story_id, column: c.column, applied: c.applied })) };
  if (!process.argv.includes('--apply')) { console.log(JSON.stringify(out, null, 2)); console.log('\nDry run only. Re-run with --apply --snapshot <file> to write.'); return; }
  const snapshot = arg('--snapshot');
  if (!snapshot) throw new Error('--apply needs --snapshot <file> (the restore point is written first)');
  await apply(changes, snapshot);
  console.log(JSON.stringify({ ...out, snapshot }, null, 2));
}

if (require.main === module) {
  main()
    .catch((err) => { console.error(JSON.stringify({ level: 'error', event: 'reword_board_stories_failed', error_class: err?.name ?? 'Error', message: String(err?.message ?? err) })); process.exitCode = 1; })
    .finally(() => sequelize.close());
}
