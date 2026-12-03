/**
 * A recording stand-in for the database, for the Library route tests (LB2.4, CC-20261201-hn2n). It answers each statement
 * the real libraryRead.ts, librarySubmit.ts and libraryStore.ts send, by its text, from a few in-memory rows, and keeps
 * every statement in `calls` so a test can prove what was (and was not) read.
 *
 * It applies the audience filter itself from the bound `libraryAudiences`, the way Postgres would apply the SQL the code
 * sends; the tests also check that the SQL carries the filter. It is not evidence of Postgres behavior: that is
 * librarySubmit.integration.test.ts (CI).
 */
import { COUNT_SQL, KEY_SQL } from '../../../services/library/librarySubmit';
import { MY_SHARES_SQL } from '../../../services/library/libraryRead';

export interface FakeItem { id: string; type: 'skill' | 'prompt'; name: string; owner: string; audience: string | null; liveVersionId: string | null; envelope: string; submitter: string }
export interface FakeVersion { id: string; item_id: string; submitter: string; key: string; sha256: string; status: string; name: string; note: string | null }
export interface FakeState { items: FakeItem[]; versions: FakeVersion[]; count: number; fail: unknown; calls: Array<{ sql: string; replacements: Record<string, any> }> }

export const fake: FakeState = { items: [], versions: [], count: 0, fail: null, calls: [] };
export const NEW_ITEM = '99999999-9999-4999-8999-999999999999';
export const NEW_VERSION = '88888888-8888-4888-8888-888888888888';

export function resetFake(): void {
  fake.items = []; fake.versions = []; fake.count = 0; fake.fail = null; fake.calls = [];
}

/** True when this statement can return item content (an envelope or a description from it). */
export const readsContent = (sql: string): boolean => /envelope/.test(sql) && /^\s*SELECT/.test(sql);

const visibleTo = (i: FakeItem, aud: string[] = []) => Boolean(i.liveVersionId && i.audience && aud.includes(i.audience));

function answer(sql: string, r: Record<string, any>): unknown[] {
  const me = r.me;
  if (sql.startsWith('SET LOCAL') || sql.includes('pg_advisory_xact_lock') || sql.startsWith('UPDATE') || sql.includes('INSERT INTO library_events')) return [];
  if (sql === KEY_SQL) return fake.versions.filter((v) => v.submitter === me && v.key === r.key).map((v) => ({ id: v.id, item_id: v.item_id, sha256: v.sha256, status: v.status }));
  if (sql === COUNT_SQL) return [{ n: String(fake.count) }];
  // Tool-standard G2: a listed item, same type and name, someone else's, that this person can see.
  if (sql.includes('lower(i.name) = lower(:name)')) {
    return fake.items.filter((i) => i.type === r.type && i.name.toLowerCase() === String(r.name).toLowerCase() && i.owner !== me
      && visibleTo(i, r.libraryAudiences)).slice(0, 1).map((i) => ({ id: i.id }));
  }
  if (sql.includes('LEFT JOIN library_versions')) {
    return fake.items.filter((i) => i.id === String(r.itemId).toLowerCase() && (i.owner === me || visibleTo(i, r.libraryAudiences))).map((i) => ({ id: i.id, name: i.name }));
  }
  if (sql.includes('WHERE submitter_email = :submitter AND idempotency_key')) return [];
  if (sql.includes('FROM library_items WHERE id = :id FOR UPDATE')) return fake.items.filter((i) => i.id === r.id).map((i) => ({ id: i.id, type: i.type }));
  if (sql.includes('INSERT INTO library_items')) return [{ id: NEW_ITEM }];
  if (sql.includes('INSERT INTO library_versions')) return [{ id: NEW_VERSION, status: 'submitted' }];
  if (sql === MY_SHARES_SQL.trim()) {
    return fake.versions.filter((v) => v.submitter === me).map((v) => ({ id: v.id, item_id: v.item_id, type: 'prompt', name: v.name, status: v.status,
      version_number: null, created_at: '2026-12-02T15:00:00.000Z', decided_at: null, decision_note: v.note, check_result: { blocked: false, findings: [] } }));
  }
  if (sql.includes('FROM library_versions WHERE id::text = lower(:id) AND submitter_email = :me')) {
    return fake.versions.filter((v) => v.id === String(r.id).toLowerCase() && v.submitter === me).map((v) => ({ id: v.id, item_id: v.item_id, status: v.status }));
  }
  const seen = fake.items.filter((i) => visibleTo(i, r.libraryAudiences) && (!r.type || i.type === r.type));
  const row = (i: FakeItem) => ({ id: i.id, type: i.type, name: i.name, description: 'about it', version_id: i.liveVersionId, version_number: 1,
    sha256: 'a'.repeat(64), approved_audience: i.audience, submitter_email: i.submitter, owner_email: i.owner, used_by: '2', envelope: i.envelope });
  if (sql.startsWith('SELECT count(*) AS n FROM library_items')) return [{ n: String(seen.length) }];
  if (sql.includes('OFFSET :offset')) return seen.slice(r.offset, r.offset + 50).map(row);
  if (sql.includes('WHERE i.id::text = lower(:id)')) return seen.filter((i) => i.id === String(r.id).toLowerCase()).map(row);
  throw new Error('fakeLibraryDb: unexpected statement ' + sql.slice(0, 80));
}

export const fakeSequelize = {
  query: async (sql: string, options: { replacements?: Record<string, any> } = {}): Promise<unknown[]> => {
    const replacements = options.replacements || {};
    fake.calls.push({ sql, replacements });
    if (fake.fail) throw fake.fail;
    return answer(sql.trim(), replacements);
  },
  transaction: async (a: unknown, b?: unknown): Promise<unknown> => {
    const work = (typeof a === 'function' ? a : b) as (t: unknown) => Promise<unknown>;
    return work({ id: typeof a === 'function' ? 'outer' : 'savepoint' });
  },
};
