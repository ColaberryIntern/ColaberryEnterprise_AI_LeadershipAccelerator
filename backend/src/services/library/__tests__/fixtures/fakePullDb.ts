/**
 * An in-memory stand-in for the database, for libraryPull's unit tests (LB4.4, CC-20261201-hn2n). It answers exactly the
 * statements in libraryPull.PULL_SQL (anything else throws), keeps every statement's name in `calls` so a test can prove
 * the lock order and that a refusal wrote nothing, and rolls its rows back when a transaction's work throws, the way
 * Postgres would. A transaction given `{ transaction }` is a SAVEPOINT: a throw inside it puts back only what it changed.
 * It is not evidence of Postgres behavior (locks, a real SQL error in a savepoint, a lost connection):
 * libraryPull.integration.test.ts is (CI).
 */
import { PULL_SQL } from '../../libraryPull';

export interface PItem { id: string; live_version_id: string | null }
export interface PVersion { id: string; item_id: string; sha256: string; status: string; submitter_email: string; version_number: number | null;
  approved_audience: string | null; decision_note?: string | null }
export interface PEvent { kind: string; item_id: string; version_id: string; actor_email: string; detail: Record<string, unknown> }
export interface PullState { items: PItem[]; versions: PVersion[]; events: PEvent[]; calls: string[]; failOn: string | null; savepoints: number }

export const pullState: PullState = { items: [], versions: [], events: [], calls: [], failOn: null, savepoints: 0 };
export function resetPullDb(): void { Object.assign(pullState, { items: [], versions: [], events: [], calls: [], failOn: null, savepoints: 0 }); }

const NAMES = Object.fromEntries(Object.entries(PULL_SQL).map(([k, v]) => [v, k])) as Record<string, string>;
export const PULL_WRITES = ['pull', 'setLive', 'event'];
export const pullWrites = (): string[] => pullState.calls.filter((c) => PULL_WRITES.includes(c));

/** The replacements every PULL_SQL statement binds; each branch reads only its own keys. */
interface R { id?: string; itemId?: string; me?: string; key?: string; reason?: string; n?: number; live?: string | null; detail?: string }

function answer(name: string, r: R): unknown[] {
  const s = pullState;
  const v = (id: unknown) => s.versions.find((x) => x.id === String(id).toLowerCase());
  switch (name) {
    case 'head': { const x = v(r.id); return x ? [{ item_id: x.item_id }] : []; }
    case 'lockItem': return s.items.filter((i) => i.id === r.itemId).map((i) => ({ ...i }));
    case 'lockVersion': { const x = v(r.id); return x ? [{ ...x }] : []; }
    case 'prior': return s.events.filter((e) => e.version_id === r.id && e.kind === 'pulled' && e.actor_email === r.me && e.detail.pullKey === r.key)
      .slice(0, 1).map((e) => ({ detail: e.detail }));
    case 'pull': { const x = v(r.id); if (x && x.status === 'approved') Object.assign(x, { status: 'pulled', decision_note: r.reason }); return []; }
    case 'earlier': return s.versions.filter((x) => x.item_id === r.itemId && x.status === 'approved' && (x.version_number ?? 0) < Number(r.n))
      .sort((a, b) => (b.version_number ?? 0) - (a.version_number ?? 0)).slice(0, 1)
      .map((x) => ({ id: x.id, submitter_email: x.submitter_email, version_number: x.version_number, approved_audience: x.approved_audience }));
    case 'setLive': { const i = s.items.find((y) => y.id === r.itemId); if (i) i.live_version_id = r.live ?? null; return []; }
    case 'event': s.events.push({ kind: 'pulled', item_id: String(r.itemId), version_id: String(r.id), actor_email: String(r.me), detail: JSON.parse(String(r.detail)) }); return [];
    default: throw new Error('fakePullDb: unexpected statement ' + name);
  }
}

const snapshot = (): string => JSON.stringify({ items: pullState.items, versions: pullState.versions, events: pullState.events });
const restore = (before: string): void => { Object.assign(pullState, JSON.parse(before)); };

export const fakePullDb = {
  query: async (sql: string, options: { replacements?: R } = {}): Promise<unknown[]> => {
    if (sql.startsWith('SET LOCAL')) { pullState.calls.push('set'); return []; }
    const name = NAMES[sql];
    if (!name) throw new Error('fakePullDb: unknown statement ' + sql.slice(0, 60));
    pullState.calls.push(name);
    if (pullState.failOn === name) throw Object.assign(new Error('simulated database failure'), { name: 'SequelizeDatabaseError', parent: { code: 'XX000' } });
    return answer(name, options.replacements || {});
  },
  /** transaction(work) or transaction({ transaction }, work): the second is a savepoint inside the first. */
  transaction: async <T>(a: unknown, b?: (t: unknown) => Promise<T>): Promise<T> => {
    const work = (typeof a === 'function' ? a : b) as (t: unknown) => Promise<T>;
    const nested = typeof a === 'object' && a !== null && 'transaction' in (a as object);
    if (nested) { pullState.savepoints++; pullState.calls.push('savepoint'); }
    const before = snapshot();
    try { return await work({ id: nested ? 'savepoint' : 'tx' }); } catch (err) { restore(before); throw err; }
  },
};
