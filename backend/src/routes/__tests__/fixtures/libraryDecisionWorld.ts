/**
 * The database for the LB2.5 route tests (CC-20261201-hn2n): one waiting share, answered by
 *   - services/library/__tests__/fixtures/fakeDecideDb.ts  for every libraryDecide statement (rolls back like Postgres)
 *   - the queue and tracker statements of libraryQueue.ts, built from that same state
 *   - fakeLibraryDb.ts                                       for LB2.4's reads (Global, my shares)
 * so a decision, the queue, the tracker and Global all see the same rows. Every statement is kept in `seen`. Not evidence of
 * Postgres behavior: libraryDecide.integration.test.ts is (CI).
 */
import { buildEnvelope, sha256Hex } from '../../../services/library/libraryHash';
import { LIBRARY_QUEUE_SQL, TRACK_SQL } from '../../../services/library/libraryQueue';
import type { ShareInput } from '../../../services/library/libraryTypes';
import { fakeDecideDb, resetDecideDb, state } from '../../../services/library/__tests__/fixtures/fakeDecideDb';
import { fake, fakeSequelize, resetFake } from './fakeLibraryDb';

export const ITEM = '11111111-1111-4111-8111-111111111111';
export const V = '22222222-2222-4222-8222-222222222222';
export const MISSING = '99999999-9999-4999-8999-999999999990';

export const world = { seen: [] as string[], queueFails: null as unknown, envelopes: new Map<string, string>(), created: '2026-12-02T15:00:00.000Z' };

/** One waiting share by `sender`, of `share`. Returns its sha256. */
export function resetWorld(sender: string, share: ShareInput): string {
  resetDecideDb(); resetFake();
  world.seen = []; world.queueFails = null; world.envelopes = new Map();
  const envelope = buildEnvelope(share);
  const sha = sha256Hex(envelope);
  world.envelopes.set(V, envelope);
  state.items = [{ id: ITEM, type: share.type, name: share.name, live_version_id: null }];
  state.versions = [{ id: V, item_id: ITEM, sha256: sha, status: 'submitted', submitter_email: sender, version_number: null, approved_audience: null,
    decision_note: null, decided_by_email: null }];
  // LB2.4's reads: the item is not live, so Global shows nothing; the sender's own share is in "my shares".
  fake.items = [{ id: ITEM, type: share.type, name: share.name, owner: sender, audience: null, liveVersionId: null, envelope, submitter: sender }];
  fake.versions = [{ id: V, item_id: ITEM, submitter: sender, key: 'key-00000009', sha256: sha, status: 'submitted', name: share.name, note: null }];
  return sha;
}

/** After a decision, LB2.4's fake sees what the decision fake holds (status, live version, audience). */
function syncReads(): void {
  for (const v of state.versions) {
    const f = fake.versions.find((x) => x.id === v.id);
    if (f) { f.status = v.status; f.note = v.decision_note; }
  }
  for (const i of state.items) {
    const f = fake.items.find((x) => x.id === i.id);
    const live = state.versions.find((v) => v.id === i.live_version_id);
    if (f) { f.liveVersionId = i.live_version_id; f.audience = live?.approved_audience ?? null; }
  }
}

function queueRows(): unknown[] {
  return state.versions.filter((v) => v.status === 'submitted').map((v) => {
    const i = state.items.find((x) => x.id === v.item_id)!;
    return { id: v.id, item_id: v.item_id, type: i.type, name: JSON.parse(world.envelopes.get(v.id) || '{}').name, submitter_email: v.submitter_email,
      created_at: world.created, is_update: Boolean(i.live_version_id), warnings: 1 };
  });
}

function trackRows(id: string): unknown[] {
  return state.versions.filter((v) => v.id === String(id).toLowerCase()).map((v) => ({ id: v.id, item_id: v.item_id, type: state.items[0].type,
    envelope: world.envelopes.get(v.id), sha256: v.sha256, check_result: { blocked: false, findings: [{ file: 'prompt.md', line: 1, rule: 'email', level: 'warn' }] },
    status: v.status, submitter_email: v.submitter_email, created_at: world.created, version_number: v.version_number, approved_audience: v.approved_audience,
    decided_at: null, decision_note: v.decision_note, live_version_id: null, live_envelope: null, live_sha256: null, live_number: null, live_audience: null }));
}

type Opts = { replacements?: Record<string, unknown> };
export const worldDb = {
  query: async (sql: string, options: Opts = {}): Promise<unknown> => {
    world.seen.push(sql);
    if (sql === LIBRARY_QUEUE_SQL) { if (world.queueFails) throw world.queueFails; return queueRows(); }
    if (sql === TRACK_SQL) return trackRows(String(options.replacements?.id));
    try { return await fakeDecideDb.query(sql, options); } catch (err) {
      if (!String((err as Error).message).startsWith('fakeDecideDb: unknown statement')) throw err;
    }
    syncReads();
    return fakeSequelize.query(sql, options);
  },
  transaction: async (a: unknown, b?: unknown): Promise<unknown> => {
    if (typeof a === 'function') { const out = await fakeDecideDb.transaction(a as (t: unknown) => Promise<unknown>); syncReads(); return out; }
    return fakeSequelize.transaction(a, b);
  },
};
