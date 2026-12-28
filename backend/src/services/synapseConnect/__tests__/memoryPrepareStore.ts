import type { PrepareJob, PrepareState, PrepareStore, PreparedResult, RequestOutcome } from '../prepareStore';
import { PREPARE_STATUSES_START } from '../prepareStore';

/**
 * In-memory PrepareStore with the same rules as the SQL (prepareStore.integration.test.ts proves the SQL itself):
 * request only from confirmed/ready/prepare_failed; claim bumps attempts and stamps the clock; a claim is stale after
 * `staleMinutes`; save and fail only for the current attempt of a preparing contact.
 */
export interface MemoryContact { job: Omit<PrepareJob, 'card'>; status: string; attempts: number; claimedAt: number | null; error: string | null; releasedAt?: number; fit?: unknown; card?: PreparedResult['card'] }

export function memoryPrepareStore(clock: { now: number }) {
  const contacts = new Map<string, MemoryContact>();
  const saves: string[] = [];
  const stale = (c: MemoryContact, minutes: number) => c.claimedAt === null || c.claimedAt < clock.now - minutes * 60_000;
  const store: PrepareStore = {
    request: async (id): Promise<RequestOutcome> => {
      const c = contacts.get(id);
      if (!c) return 'not_found';
      if ((PREPARE_STATUSES_START as readonly string[]).includes(c.status)) { Object.assign(c, { status: 'preparing', attempts: 0, claimedAt: null, error: null }); return 'started'; }
      return c.status === 'preparing' ? 'already' : 'not_ready';
    },
    state: async (id): Promise<PrepareState | null> => {
      const c = contacts.get(id);
      return c ? { status: c.status, attempts: c.attempts, error_class: c.error, claimed: c.claimedAt !== null } : null;
    },
    failExhausted: async (max, minutes) => {
      let n = 0;
      for (const c of contacts.values()) {
        if (c.status === 'preparing' && c.attempts >= max && c.claimedAt !== null && stale(c, minutes)) {
          Object.assign(c, { status: 'prepare_failed', error: c.error ?? 'StaleClaim', claimedAt: null }); n += 1;
        }
      }
      return n;
    },
    claimNext: async (max, minutes, wait = 0) => {
      const due = (c: MemoryContact) => (c.claimedAt !== null ? stale(c, minutes)
        : c.attempts === 0 || (c.releasedAt ?? 0) < clock.now - wait * c.attempts * 60_000);
      for (const [id, c] of contacts) {
        if (c.status === 'preparing' && c.attempts < max && due(c)) {
          c.attempts += 1; c.claimedAt = clock.now;
          return { id, attempt: c.attempts };
        }
      }
      return null;
    },
    load: async (id) => {
      const c = contacts.get(id);
      if (!c) return null;
      const k = c.card;
      return { ...c.job, card: k ? { token: k.token, expires_at: k.expires_at, revision: k.revision, content_hash: k.content_hash } : null };
    },
    save: async (id, attempt, result) => {
      const c = contacts.get(id);
      if (!c || c.status !== 'preparing' || c.attempts !== attempt) return false;
      Object.assign(c, { status: 'ready', claimedAt: null, error: null, fit: result.fit, card: result.card });
      saves.push(id);
      return true;
    },
    fail: async (id, attempt, errorClass, max) => {
      const c = contacts.get(id);
      if (!c || c.status !== 'preparing' || c.attempts !== attempt) return 'lost';
      c.claimedAt = null; c.error = errorClass; c.releasedAt = clock.now;
      if (c.attempts >= max) { c.status = 'prepare_failed'; return 'failed'; }
      return 'retry';
    },
  };
  return { store, contacts, saves };
}
