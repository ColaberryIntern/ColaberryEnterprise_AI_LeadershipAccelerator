import fs from 'fs';
import path from 'path';
import { QueryTypes, type Sequelize } from 'sequelize';
import { libraryCounts } from './libraryRouteHarness';
import type { BoardError, Profile } from './boardLibraryProfiles';

/**
 * The steps of the whole Library flow for libraryEndToEnd.integration.test.ts (LB4.5, CC-20261201-hn2n), each one a
 * person's click on their own board (M0 Q2 = C: nothing is added without one), driven through the board's own Library
 * controller (boardLibraryProfiles.ts `lib()`) against the real routes and Postgres. Integration tests only.
 *
 *   shareSkill     Share, Preview, Send for approval of one skill on the sharer's board; a second share of the same name is
 *                  the next version of the same item (libraryStore: one item per owner, type and name)
 *   openGlobal     Global as the person sees it after Open or Refresh, through the controller
 *   add            Add to mine for the live version shown in Global
 *   skillPath      where an added skill is on that person's computer
 *   state          every Library table's row count, and the events of each kind (a repeated step must change none)
 *   installsOf     the versions an item's install rows hold (C2, D11): no emails
 *   refusedBy      the server's error class for a call the board sent, or the board's own when nothing was sent
 */

export const SKILL_FIELDS = { description: 'Turn notes into a summary', howToUse: 'Paste the notes', example: 'Monday stand-up notes', whyYouUseIt: 'Saves an hour' };

/** One skill shared from `p` (its local copy is created or changed to `body`). Returns the new version's id. */
export async function shareSkill(p: Profile, name: string, body: string): Promise<string> {
  const key = `skill:${name}`;
  const files = [{ path: 'SKILL.md', text: `---\nname: ${name}\ndescription: Turn meeting notes into a summary\n---\n${body}` }];
  const have = p.items.find((i) => i.key === key);
  if (have) have.files = files;
  else p.items.push({ key, type: 'skill', source: 'user', name, fillName: name, description: 'Turn notes into a summary', files });
  const before = new Set((await p.mine()).map((s) => s.id));
  const draft = await p.share(key, { fields: SKILL_FIELDS });
  if (draft.status !== 'submitted') throw new Error(`${p.label}: the share is ${draft.status}`);
  const made = (await p.mine()).filter((s) => s.name === `team-${name}` && !before.has(s.id));
  if (made.length !== 1) throw new Error(`${p.label}: expected one new share of team-${name}, found ${made.length}`);
  return made[0].id;
}

/** Global through the controller, opened or refreshed. */
// any: libglobal.js's plain-JS page model.
export async function openGlobal(p: Profile): Promise<any> {
  const lib = p.lib();
  await lib.handle({ type: 'lsmine' }); // the person's standing (who may see Global), as the page's first draw reads it
  await lib.handle({ type: lib.view().global.opened ? 'lgrefresh' : 'lgopen' });
  return lib.view().global;
}

/** Add to mine for the version shown in Global. Returns its Global row. */
export async function add(p: Profile, versionId: string): Promise<{ id: string; versionId: string; usedBy: number }> {
  const row = (await openGlobal(p)).items.find((i: { versionId: string }) => i.versionId === versionId);
  if (!row) throw new Error(`${p.label}: version ${versionId} is not in Global`);
  await p.lib().handle({ type: 'lgadd', id: row.id, versionId });
  return row;
}

export const skillPath = (p: Profile, team: string) => path.join(p.home, 'skills', team, 'SKILL.md');
export const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
/** The skill folders on this computer (a second copy of an item would show here). */
export const skillFolders = (p: Profile) => fs.readdirSync(path.join(p.home, 'skills')).sort();

/** Every Library table's row count and the events of each kind. */
export async function state(db: Sequelize): Promise<Record<string, number>> {
  const kinds = await db.query<{ kind: string; n: number }>('SELECT kind, count(*)::int AS n FROM library_events GROUP BY kind', { type: QueryTypes.SELECT });
  return { ...(await libraryCounts(db)), ...Object.fromEntries(kinds.map((k) => [`event:${k.kind}`, k.n])) };
}

/** The version each install row of this item holds (null = none), sorted. */
export async function installsOf(db: Sequelize, itemId: string): Promise<Array<string | null>> {
  return (await db.query<{ v: string | null }>('SELECT version_id::text AS v FROM library_installs WHERE item_id = :itemId ORDER BY v',
    { replacements: { itemId }, type: QueryTypes.SELECT })).map((r) => r.v);
}

/** A version's status and sha256, its item, and the item's live version now. */
export async function versionOf(db: Sequelize, id: string): Promise<{ status: string; live: string | null; sha256: string; item: string }> {
  return (await db.query<{ status: string; live: string | null; sha256: string; item: string }>(
    'SELECT v.status, i.live_version_id::text AS live, v.sha256, i.id::text AS item FROM library_versions v JOIN library_items i ON i.id = v.item_id WHERE v.id = :id',
    { replacements: { id }, type: QueryTypes.SELECT }))[0];
}

// ---- LB3.4's helpers, moved here from libraryEndToEnd.integration.test.ts (LB4.5) so that file stays under 500 lines ----

/** A saved prompt on the person's computer. */
export function savedPrompt(p: Profile, label: string, text = `Summarize ${label} in five bullets.`) {
  const key = `saved:${label}`;
  p.items.push({ key, type: 'prompt', source: 'saved', name: `Prompt ${label}`, text });
  return { key, name: `Prompt ${label}`, text };
}
export const PROMPT_FIELDS = { description: 'Summarize the week', whyYouUseIt: 'Saves time every Friday' };
/** Share one saved prompt; it must be sent and waiting. Returns it with its version id. */
export async function sharePrompt(p: Profile, label: string) {
  const it = savedPrompt(p, label);
  const draft = await p.share(it.key, { fields: PROMPT_FIELDS });
  if (draft.step !== 'sent' || draft.status !== 'submitted') throw new Error(`${p.label}: the share is ${draft.step} ${draft.status}`);
  const s = (await p.mine()).find((x) => x.name === it.name);
  if (!s) throw new Error(`${it.name} is not in My shares`);
  return { ...it, id: s.id };
}
/** A version's status, decision time and number of decisions (approved, sent back, rejected). */
export async function decisionsOf(db: Sequelize, id: string) {
  return (await db.query<{ status: string; decided_at: Date | null; decisions: number }>(
    `SELECT v.status, v.decided_at, (SELECT count(*)::int FROM library_events e WHERE e.version_id = v.id AND e.kind IN ('approved', 'sent_back', 'rejected')) AS decisions
       FROM library_versions v WHERE v.id = :id`, { replacements: { id }, type: QueryTypes.SELECT }))[0];
}
/** The Library shares in this person's queue (as boards that ask with ?shares=1 see it). */
export const queueIds = async (p: Profile) => ((await p.ent.get('/api/board/queue?shares=1')).items as Array<{ kind: string; id: string }>)
  .filter((i) => i.kind === 'library').map((i) => i.id);
/** Global as the person sees it after Open (or Refresh), through libglobal.js alone. */
export async function globalList(p: Profile) {
  await p.shares.read(true);
  await p.global.handle({ type: p.global.view().opened ? 'lgrefresh' : 'lgopen' });
  return p.global.view();
}

/** [board error class, server error class] of a refused call; throws when the call was not refused. */
export async function refusedBy(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try { await work; } catch (e) { const b = e as BoardError; return [b.errorClass, b.serverClass]; }
  throw new Error('expected the board call to be refused');
}
