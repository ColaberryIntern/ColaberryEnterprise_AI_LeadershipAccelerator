import { WorkflowError } from '../content/contentWorkflowService';
import { centralDateKey } from '../centralDate';
import { postRef, readLinkedInExport, type ExportRow, type LinkedInExport } from './linkedInExport';
import { NO_NUMBERS, NUMBER_KEYS, sequelizePerformanceStore, type Numbers, type PerformanceStore, type Published, type SnapshotWrite, type Subject } from './performanceStore';

/**
 * The networks' own numbers for the brand's posts and videos (BE7.3, BCE-30): by import or by hand. There is no API pull:
 * LinkedIn's member analytics need an access the app does not have (the adapter's fetchOrganicMetrics throws).
 *
 * MATCHED, NEVER GUESSED. A row of the export belongs to a post only when LinkedIn's id in it is that post's recorded id,
 * or when Ali said so. LinkedIn gives one post more than one id: the publisher records the `ugcPost` one while the export
 * may name the `activity` one, and nothing in either says they are the same post. Such a row is listed as unmatched with
 * its address and date. Ali picks the post once; the pairing is kept with the numbers, so every later file matches.
 *
 * IDEMPOTENT. One row per post, source, day and length of time: the same file again updates the same rows.
 *
 * FAILURE. A file that cannot be read, or has no posts, throws WorkbookError and writes nothing. The rows of one file are
 * written in one transaction. Nothing retries: Ali presses Import again.
 */
export const IMPORT_ROWS_MAX = 500;

export interface UnmatchedRow { ref: string; url: string; published_on: string | null; reason: string }
export interface ImportResult {
  saved: number; created: number; updated: number;
  captured_on: string; period_days: number;
  unmatched: UnmatchedRow[];
  unreadable: LinkedInExport['unreadable'];
}

const sameSubject = (a: Subject, b: Subject): boolean => a.kind === b.kind && a.id === b.id;

export interface Matched { row: ExportRow; itemId: string }
/** Pure. `picked` is what Ali chose on the page for this file: LinkedIn's id to the post's id. */
export function matchRows(
  rows: readonly ExportRow[], posts: readonly Published[], known: ReadonlyArray<{ ref: string; itemId: string }>, picked: Readonly<Record<string, string>> = {},
): { matched: Matched[]; unmatched: UnmatchedRow[] } {
  const mine = new Set(posts.map((p) => p.subject.id));
  const byRef = new Map<string, string>();
  for (const k of known) if (mine.has(k.itemId)) byRef.set(k.ref, k.itemId);
  for (const p of posts) for (const ref of [postRef(p.external_id), postRef(p.url)]) if (ref) byRef.set(ref, p.subject.id); // the recorded id always wins
  const matched: Matched[] = [];
  const unmatched: UnmatchedRow[] = [];
  const taken = new Set<string>();
  const list = (row: ExportRow, reason: string) => unmatched.push({ ref: row.ref, url: row.url, published_on: row.published_on, reason });
  // The sure matches first, so a pick can never take a post away from its own row.
  const order = [...rows].sort((a, b) => Number(byRef.has(b.ref)) - Number(byRef.has(a.ref)));
  for (const row of order) {
    const itemId = byRef.get(row.ref) ?? (Object.hasOwn(picked, row.ref) ? picked[row.ref] : undefined);
    if (!itemId) { list(row, 'No post here has this LinkedIn id.'); continue; }
    if (!mine.has(itemId)) { list(row, 'The post you chose is not a live LinkedIn post of this brand.'); continue; }
    if (taken.has(itemId)) { list(row, 'Another row of this file is already that post.'); continue; }
    taken.add(itemId);
    matched.push({ row, itemId });
  }
  return { matched, unmatched };
}

export async function importLinkedIn(
  p: { brandId: string; file: Buffer; picked?: Record<string, string>; enteredBy: string | null },
  store: PerformanceStore = sequelizePerformanceStore, now: Date = new Date(),
): Promise<ImportResult> {
  const out = readLinkedInExport(p.file);
  if (out.rows.length > IMPORT_ROWS_MAX) throw new WorkflowError(`That file has more than ${IMPORT_ROWS_MAX} posts. Export a shorter time.`, 400, 'ValidationError');
  const today = centralDateKey(now.getTime());
  const capturedOn = out.captured_on && out.captured_on < today ? out.captured_on : today; // a range that ends later still ends today
  const posts = (await store.published(p.brandId)).filter((x) => x.subject.kind === 'post');
  const { matched, unmatched } = matchRows(out.rows, posts, await store.knownRefs(p.brandId), p.picked);
  const writes: SnapshotWrite[] = matched.map(({ row, itemId }) => ({
    brandId: p.brandId, subject: { kind: 'post', id: itemId }, source: 'import', capturedOn, periodDays: out.period_days,
    numbers: { ...NO_NUMBERS, ...row.metrics }, externalRef: row.ref, enteredBy: p.enteredBy,
  }));
  const saved = writes.length ? await store.save(writes) : { created: 0, updated: 0 };
  return { saved: writes.length, ...saved, captured_on: capturedOn, period_days: out.period_days, unmatched, unreadable: out.unreadable };
}

/** What can be typed in for each kind. Anything else is refused, so a YouTube number never lands on a LinkedIn post. */
export const MANUAL_KEYS: Record<Subject['kind'], ReadonlyArray<keyof Numbers>> = {
  post: ['impressions', 'reactions', 'comments', 'shares', 'clicks'],
  video: ['views', 'watch_minutes', 'subscribers_gained', 'comments'],
};

/** Numbers Ali read off LinkedIn or YouTube Studio today: totals to date. A second entry the same day corrects the first. */
export async function saveManual(
  p: { brandId: string; subject: Subject; numbers: Partial<Numbers>; enteredBy: string | null },
  store: PerformanceStore = sequelizePerformanceStore, now: Date = new Date(),
): Promise<{ created: boolean }> {
  const given = NUMBER_KEYS.filter((k) => p.numbers[k] !== undefined && p.numbers[k] !== null);
  if (given.length === 0) throw new WorkflowError('Type at least one number.', 400, 'ValidationError');
  const wrong = given.find((k) => !MANUAL_KEYS[p.subject.kind].includes(k));
  if (wrong) throw new WorkflowError(`"${wrong}" is not a number for a ${p.subject.kind === 'post' ? 'LinkedIn post' : 'YouTube video'}.`, 400, 'ValidationError');
  if (!(await store.published(p.brandId)).some((x) => sameSubject(x.subject, p.subject))) {
    throw new WorkflowError('That is not a live post or video of this brand.', 404, 'NotFound');
  }
  const numbers = { ...NO_NUMBERS };
  for (const k of given) numbers[k] = p.numbers[k] as number;
  const r = await store.save([{
    brandId: p.brandId, subject: p.subject, source: 'manual', capturedOn: centralDateKey(now.getTime()), periodDays: 0, numbers, externalRef: null, enteredBy: p.enteredBy,
  }]);
  return { created: r.created === 1 };
}
