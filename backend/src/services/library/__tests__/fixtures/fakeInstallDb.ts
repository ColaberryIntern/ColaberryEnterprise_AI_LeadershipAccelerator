/**
 * An in-memory stand-in for the five Library tables, answering exactly the SQL libraryInstalls.ts sends (LB4.1,
 * CC-20261201-hn2n). It keeps the unique rules the real tables have (grants per person, version and device; installs per
 * person, item and device; install_change ids and numbers per person, item and device), and a transaction that throws
 * puts every table back as it was (a rollback). It applies the audience filter itself from `libraryAudiences`, the way
 * Postgres would apply the SQL; the tests also check the SQL carries the filter. It is NOT evidence of Postgres behavior:
 * libraryInstalls.integration.test.ts is (CI).
 */
import { liveAudienceFilter } from '../../libraryAccess';
import {
  downloadSql, ENSURE_ROW_SQL, EVENT_SQL, GRANT_SQL, GRANTED_SQL, KNOWN_ITEM_SQL, LOCK_ROW_SQL, MOVE_ROW_SQL, replacementSql, SEEN_SQL, STATUS_SQL,
} from '../../libraryInstalls';

export interface FItem { id: string; type: 'skill' | 'prompt'; name: string; live: string | null }
export interface FVersion { id: string; item: string; status: string; audience: string | null; envelope: string; sha256: string; number: number | null }
export interface FInstall { id: string; me: string; item: string; device: string; version: string | null; last: number }
export interface FEvent { me: string; item: string; device: string; changeId: string; number: number; version: string | null; detail: string }
// any: the replacements of every statement the fake answers; each branch reads only the named keys its statement uses.
type R = Record<string, any>;

export function fakeInstallDb() {
  const s = {
    items: [] as FItem[], versions: [] as FVersion[], grants: [] as Array<{ me: string; version: string; device: string }>,
    installs: [] as FInstall[], events: [] as FEvent[], calls: [] as Array<{ sql: string; r: R }>,
    /** Throws this error at the next statement whose text contains `failOn` (any statement when failOn is ''). */
    fail: null as null | { failOn: string; error: unknown },
  };
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const visible = (aud: string[] | undefined) => (i: FItem) => {
    const v = s.versions.find((x) => x.id === i.live);
    return !!v && v.status === 'approved' && !!v.audience && (aud || []).includes(v.audience);
  };
  const filters = () => [['employees'], ['employees_and_interns'], ['employees', 'employees_and_interns']].map((a) => liveAudienceFilter(a).sql);

  function answer(sql: string, r: R): unknown[] {
    if (filters().some((f) => sql === downloadSql(f))) {
      return s.items.filter((i) => i.id === String(r.id).toLowerCase() && visible(r.libraryAudiences)(i)).map((i) => {
        const v = s.versions.find((x) => x.id === i.live)!;
        return { id: i.id, type: i.type, name: i.name, version_id: v.id, version_number: v.number, sha256: v.sha256, envelope: v.envelope, status: v.status, approved_audience: v.audience };
      });
    }
    if (sql === GRANT_SQL) {
      if (!s.versions.some((v) => v.id === r.versionId)) throw Object.assign(new Error('fk'), { name: 'SequelizeForeignKeyConstraintError', parent: { code: '23503' } });
      if (!s.grants.some((g) => g.me === r.me && g.version === r.versionId && g.device === r.device)) s.grants.push({ me: r.me, version: r.versionId, device: r.device });
      return [];
    }
    const itemOf = (vid: string) => s.versions.find((v) => v.id === vid)?.item;
    if (sql === KNOWN_ITEM_SQL) {
      const item = s.items.find((i) => i.id === String(r.item).toLowerCase());
      return item && s.grants.some((g) => g.me === r.me && g.device === r.device && itemOf(g.version) === item.id) ? [{ id: item.id }] : [];
    }
    if (sql === ENSURE_ROW_SQL) {
      if (!s.installs.some((x) => x.me === r.me && x.item === r.item && x.device === r.device)) s.installs.push({ id: id(), me: r.me, item: r.item, device: r.device, version: null, last: 0 });
      return [];
    }
    if (sql === LOCK_ROW_SQL) return s.installs.filter((x) => x.me === r.me && x.item === r.item && x.device === r.device).map((x) => ({ id: x.id, last_change_number: x.last }));
    if (sql === SEEN_SQL) {
      return s.events.filter((e) => e.me === r.me && e.item === r.item && e.device === r.device && (r.ids.includes(e.changeId) || r.numbers.includes(e.number)))
        .map((e) => ({ change_id: e.changeId, change_number: e.number }));
    }
    if (sql === GRANTED_SQL) {
      return s.grants.filter((g) => g.me === r.me && g.device === r.device && itemOf(g.version) === r.item && r.versions.includes(g.version)).map((g) => ({ version_id: g.version }));
    }
    if (sql === EVENT_SQL) {
      const same = (e: FEvent) => e.me === r.me && e.item === r.item && e.device === r.device;
      if (s.events.some((e) => same(e) && (e.changeId === r.changeId || e.number === r.number))) {
        throw Object.assign(new Error('duplicate'), { name: 'SequelizeUniqueConstraintError', parent: { code: '23505' } });
      }
      s.events.push({ me: r.me, item: r.item, device: r.device, changeId: r.changeId, number: r.number, version: r.versionId, detail: r.detail });
      return [];
    }
    if (sql === MOVE_ROW_SQL) { const x = s.installs.find((i) => i.id === r.id)!; x.version = r.versionId; x.last = r.number; return []; }
    if (filters().some((f) => sql === replacementSql(f))) { // LB4.4: the live version of a pulled version's item, if visible
      return s.versions.filter((pv) => r.pulled.includes(pv.id) && pv.status === 'pulled').flatMap((pv) => {
        const i = s.items.find((x) => x.id === pv.item);
        const v = i && visible(r.libraryAudiences)(i) ? s.versions.find((x) => x.id === i.live) : undefined;
        return v ? [{ pulled_id: pv.id, version_id: v.id, version_number: v.number }] : [];
      });
    }
    if (sql === STATUS_SQL) {
      return s.grants.filter((g) => g.me === r.me && g.device === r.device && r.versions.includes(g.version))
        .map((g) => ({ version_id: g.version, status: s.versions.find((v) => v.id === g.version)!.status }));
    }
    throw new Error('fakeInstallDb: unexpected statement ' + sql.slice(0, 80));
  }

  let turn: Promise<unknown> = Promise.resolve();
  const snapshot = () => JSON.stringify({ items: s.items, versions: s.versions, grants: s.grants, installs: s.installs, events: s.events });
  const db = {
    query: async (sql: string, o: { replacements?: R } = {}): Promise<unknown[]> => {
      const r = o.replacements || {};
      s.calls.push({ sql, r });
      if (s.fail && (s.fail.failOn === '' || sql.includes(s.fail.failOn))) { const e = s.fail.error; s.fail = null; throw e; }
      return answer(sql, r);
    },
    // One transaction at a time, as the real row locks (FOR UPDATE on the install row, FOR SHARE on the version) make
    // overlapping reports for the same row wait their turn. Without this, two overlapping calls would interleave here
    // in a way Postgres never allows, and the rollback snapshot would undo the other call's work.
    transaction: <T>(fn: (t: unknown) => Promise<T>): Promise<T> => {
      const run = turn.then(async () => {
        const before = snapshot();
        try { return await fn({ id: 'tx' }); } catch (e) { Object.assign(s, JSON.parse(before)); throw e; }
      });
      turn = run.then(() => undefined, () => undefined);
      return run;
    },
  };
  // any: stands in for a Sequelize instance, of which it implements only query() and transaction() as the services call them.
  return { s, db: db as any, id };
}
