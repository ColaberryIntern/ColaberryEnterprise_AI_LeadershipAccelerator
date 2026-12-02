/**
 * An in-memory stand-in for the database, for libraryDecide's unit tests (LB2.5, CC-20261201-hn2n). It answers exactly the
 * statements in libraryDecide.SQL (anything else throws), keeps every statement's name in `calls` so a test can prove the
 * order and that a refusal wrote nothing, and rolls its rows back when the transaction's work throws, the way Postgres
 * would. It is not evidence of Postgres behavior (locks, triggers, the unique index): libraryDecide.integration.test.ts is.
 */
import { SQL } from '../../libraryDecide';

export interface FakeItem { id: string; type: string; name: string; live_version_id: string | null }
export interface FakeVersion { id: string; item_id: string; sha256: string; status: string; submitter_email: string; version_number: number | null;
  approved_audience: string | null; decision_note: string | null; decided_by_email: string | null }
export interface FakeEvent { kind: string; item_id: string; version_id: string; actor_email: string; detail: Record<string, unknown> }
export interface DecideState { items: FakeItem[]; versions: FakeVersion[]; events: FakeEvent[]; calls: string[]; failOn: string | null }

export const state: DecideState = { items: [], versions: [], events: [], calls: [], failOn: null };
export function resetDecideDb(): void { state.items = []; state.versions = []; state.events = []; state.calls = []; state.failOn = null; }

const NAMES = Object.fromEntries(Object.entries(SQL).map(([k, v]) => [v, k])) as Record<string, string>;
export const WRITES = ['approve', 'makeLive', 'close', 'event'];
export const writes = (): string[] => state.calls.filter((c) => WRITES.includes(c));

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- replacements are whatever the SQL binds
function answer(name: string, r: R): unknown[] {
  const v = (id: unknown) => state.versions.find((x) => x.id === String(id).toLowerCase());
  switch (name) {
    case 'head': { const x = v(r.id); return x ? [{ item_id: x.item_id }] : []; }
    case 'lockItem': return state.items.filter((i) => i.id === r.itemId).map((i) => ({ ...i }));
    case 'lockVersion': { const x = v(r.id); return x ? [{ ...x }] : []; }
    case 'prior': return state.events.filter((e) => e.version_id === r.id && ['approved', 'sent_back', 'rejected'].includes(e.kind)
      && e.actor_email === r.me && e.detail.decisionKey === r.key).slice(0, 1).map((e) => ({ kind: e.kind, detail: e.detail }));
    case 'nameTaken': return state.items.filter((i) => i.type === r.type && i.name.toLowerCase() === String(r.name).toLowerCase()
      && i.live_version_id && i.id !== r.itemId).map((i) => ({ id: i.id }));
    case 'nextNumber': return [{ n: String(Math.max(0, ...state.versions.filter((x) => x.item_id === r.itemId).map((x) => x.version_number ?? 0)) + 1) }];
    case 'approve': { const x = v(r.id); if (x && x.status === 'submitted') Object.assign(x, { status: 'approved', approved_audience: r.audience, version_number: r.n, decided_by_email: r.me }); return []; }
    case 'makeLive': { const i = state.items.find((y) => y.id === r.itemId); if (i) i.live_version_id = r.id; return []; }
    case 'close': { const x = v(r.id); if (x && x.status === 'submitted') Object.assign(x, { status: r.status, decision_note: r.note, decided_by_email: r.me }); return []; }
    case 'event': state.events.push({ kind: r.kind, item_id: r.itemId, version_id: r.id, actor_email: r.me, detail: JSON.parse(r.detail) }); return [];
    default: throw new Error('fakeDecideDb: unexpected statement ' + name);
  }
}

export const fakeDecideDb = {
  query: async (sql: string, options: { replacements?: R } = {}): Promise<unknown[]> => {
    if (sql.startsWith('SET LOCAL')) { state.calls.push('set'); return []; }
    const name = NAMES[sql];
    if (!name) throw new Error('fakeDecideDb: unknown statement ' + sql.slice(0, 60));
    state.calls.push(name);
    if (state.failOn === name) throw Object.assign(new Error('simulated database failure'), { name: 'SequelizeDatabaseError', parent: { code: 'XX000' } });
    return answer(name, options.replacements || {});
  },
  transaction: async <T>(work: (t: unknown) => Promise<T>): Promise<T> => {
    const before = JSON.stringify({ items: state.items, versions: state.versions, events: state.events });
    try { return await work({ id: 'tx' }); } catch (err) {
      const b = JSON.parse(before) as Pick<DecideState, 'items' | 'versions' | 'events'>;
      state.items = b.items; state.versions = b.versions; state.events = b.events;
      throw err;
    }
  },
};
