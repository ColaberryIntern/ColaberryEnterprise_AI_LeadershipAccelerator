import { QueryTypes } from 'sequelize';

/**
 * Cory chat from the Work Connect office (WC1.3, CC-20261205-sch1). Only the owner may chat (isCoryAuthorizedIdentity,
 * checked by the route); this module only runs the command safely.
 *
 * In-process: it calls executeCoryCommand directly (coryEngine.ts:428), exactly as the admin Cory route does. There is no
 * HTTP hop, so there is no abort signal: a slow command keeps running after we stop waiting.
 *
 * "Send twice in a second sends once": every send carries a client id (a uuid per draft, kept across retries) that is
 * claimed in office_cory_sends with INSERT ... ON CONFLICT DO NOTHING. Only the claimer runs Cory.
 *   - a duplicate whose reply is stored gets that reply (duplicate:true) without a second run;
 *   - a duplicate still in flight gets state 'working' (never a second run);
 *   - a claim that settled with an error is released by the next send, so the user's retry runs once more;
 *   - someone else's client id is refused (409).
 * Timeout: after TIMEOUT_MS the route answers 'working' and the claim STAYS in flight; when the command settles its reply
 * (or error) is written to the claim, and a poll or a re-send returns it.
 * Retry: at most once, after RETRY_DELAY_MS, and only on errors this call can throw transiently (a database connection
 * error, or a network errno from the model call). Anything else fails at once.
 * Stuck: a claim still 'working' after STUCK_MS (well past TIMEOUT_MS: the process died, or the engine never settled) is
 * failed when it is next read, so the page stops polling and a re-send runs it again. If writing the result (settle) throws,
 * the claim is released instead, so it never sits 'working' forever.
 * Claims older than 24 h are pruned on insert. Failure of the store itself propagates (the route answers 503).
 */
export const TIMEOUT_MS = 30_000, RETRY_DELAY_MS = 1_000, STUCK_MS = 120_000;
export const STUCK_ERROR = 'Cory took too long on that one. Send it again to retry.';
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED']);

export interface CoryReply { message: string }
export interface ClaimRow { email: string; reply: CoryReply | null; error: string | null; createdAt: number }
export type CoryOutcome =
  | { state: 'done'; reply: CoryReply; duplicate: boolean }
  | { state: 'working' }
  | { state: 'failed'; error: string; errorClass: string };

export class CoryRefused extends Error { constructor(message: string, readonly status: number) { super(message); this.name = 'CoryRefused'; } }

export interface CorySendStore {
  claim(clientId: string, email: string): Promise<boolean>;
  get(clientId: string): Promise<ClaimRow | null>;
  settle(clientId: string, reply: CoryReply | null, error: string | null): Promise<void>;
  release(clientId: string): Promise<void>;
}
export interface CoryDeps {
  store: CorySendStore;
  run(command: string): Promise<CoryReply>;
  sleep?(ms: number): Promise<void>;
  timeoutMs?: number;
  now?(): number;
  log?(level: 'info' | 'warn' | 'error', event: string, errorClass?: string): void;
}

/** True for the errors executeCoryCommand can throw that are worth one more try. */
export function isTransient(err: unknown): boolean {
  const e = err as { name?: string; code?: string; cause?: { code?: string } } | null;
  if (!e) return false;
  if (typeof e.name === 'string' && e.name.startsWith('SequelizeConnection')) return true;
  return TRANSIENT_CODES.has(String(e.code || '')) || TRANSIENT_CODES.has(String(e.cause?.code || ''));
}
const classOf = (err: unknown) => (err as Error)?.name || 'UnknownError';

async function runWithRetry(command: string, deps: CoryDeps): Promise<CoryReply> {
  try { return await deps.run(command); } catch (err) {
    if (!isTransient(err)) throw err;
    deps.log?.('warn', 'office_cory_retry', classOf(err));
    await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(RETRY_DELAY_MS);
    return deps.run(command);
  }
}

const isStuck = (row: ClaimRow, now: number) => !row.reply && !row.error && now - row.createdAt > STUCK_MS;

function fromRow(row: ClaimRow, now: number): CoryOutcome {
  if (row.reply) return { state: 'done', reply: row.reply, duplicate: true };
  if (row.error) return { state: 'failed', error: row.error, errorClass: 'CoryFailed' };
  if (isStuck(row, now)) return { state: 'failed', error: STUCK_ERROR, errorClass: 'CoryStuck' };
  return { state: 'working' };
}

/** Write the result; if that write fails, release the claim so it cannot stay 'working'. Never throws. */
async function settleOrRelease(clientId: string, reply: CoryReply | null, error: string | null, deps: CoryDeps): Promise<void> {
  try { await deps.store.settle(clientId, reply, error); } catch (err) {
    deps.log?.('error', 'office_cory_settle_failed', classOf(err));
    try { await deps.store.release(clientId); } catch (err2) { deps.log?.('error', 'office_cory_release_failed', classOf(err2)); }
  }
}

/** Send one command for `email` under `clientId`. */
export async function sendToCory(email: string, clientId: string, command: string, deps: CoryDeps): Promise<CoryOutcome> {
  const now = deps.now ?? Date.now;
  let claimed = await deps.store.claim(clientId, email);
  if (!claimed) {
    const row = await deps.store.get(clientId);
    if (row && row.email !== email) throw new CoryRefused('That message id belongs to someone else.', 409);
    const prior = row ? fromRow(row, now()) : null;
    if (prior && prior.state !== 'failed') return prior;
    if (row) await deps.store.release(clientId); // it failed (or got stuck) last time: this send is the retry
    claimed = await deps.store.claim(clientId, email);
    if (!claimed) { const again = await deps.store.get(clientId); return again ? fromRow(again, now()) : { state: 'working' }; }
  }

  const running = runWithRetry(command, deps).then(
    async (reply) => { await settleOrRelease(clientId, reply, null, deps); return reply; },
    async (err) => { await settleOrRelease(clientId, null, 'Cory could not answer that just now.', deps); throw err; },
  );
  running.catch(() => undefined); // settled into the claim; the caller sees it below or on a poll
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), deps.timeoutMs ?? TIMEOUT_MS); });
  try {
    const out = await Promise.race([running, late]);
    if (out === 'late') { deps.log?.('info', 'office_cory_still_working'); return { state: 'working' }; }
    return { state: 'done', reply: out, duplicate: false };
  } catch (err) {
    deps.log?.('error', 'office_cory_failed', classOf(err));
    return { state: 'failed', error: 'Cory could not answer that just now. Send it again to retry.', errorClass: classOf(err) };
  } finally { clearTimeout(timer); }
}

/** What a send under `clientId` came to, for its owner; null when there is no such send. */
export async function corySendState(email: string, clientId: string, store: CorySendStore, now: () => number = Date.now): Promise<CoryOutcome | null> {
  const row = await store.get(clientId);
  if (!row || row.email !== email) return null;
  // A stuck claim is written as failed, so a re-send releases it and runs again. A reply that lands later still wins.
  if (isStuck(row, now())) await store.settle(clientId, null, STUCK_ERROR);
  return fromRow(row, now());
}

let ready: Promise<void> | null = null;
async function db() {
  const { sequelize } = await import('../../config/database');
  if (!ready) {
    ready = sequelize.query(`CREATE TABLE IF NOT EXISTS office_cory_sends (
      client_id uuid PRIMARY KEY, email text NOT NULL, reply jsonb, error text, created_at timestamptz NOT NULL DEFAULT NOW())`)
      .then(() => undefined).catch((err) => { ready = null; throw err; });
  }
  await ready;
  return sequelize;
}

export const sqlCorySendStore: CorySendStore = {
  async claim(clientId, email) {
    const s = await db();
    await s.query(`DELETE FROM office_cory_sends WHERE created_at < NOW() - INTERVAL '24 hours'`);
    const rows = await s.query<{ client_id: string }>(`INSERT INTO office_cory_sends (client_id, email) VALUES (:clientId, :email)
      ON CONFLICT (client_id) DO NOTHING RETURNING client_id`, { replacements: { clientId, email }, type: QueryTypes.SELECT });
    return rows.length > 0;
  },
  async get(clientId) {
    const s = await db();
    const rows = await s.query<{ email: string; reply: CoryReply | null; error: string | null; created_at: Date | string }>(
      'SELECT email, reply, error, created_at FROM office_cory_sends WHERE client_id = :clientId', { replacements: { clientId }, type: QueryTypes.SELECT });
    const r = rows[0];
    return r ? { email: r.email, reply: r.reply ?? null, error: r.error ?? null, createdAt: new Date(r.created_at).getTime() } : null;
  },
  async settle(clientId, reply, error) {
    const s = await db();
    await s.query('UPDATE office_cory_sends SET reply = CAST(:reply AS jsonb), error = :error WHERE client_id = :clientId',
      { replacements: { clientId, reply: reply ? JSON.stringify(reply) : null, error } });
  },
  async release(clientId) {
    const s = await db();
    await s.query('DELETE FROM office_cory_sends WHERE client_id = :clientId', { replacements: { clientId } });
  },
};

/** The real command: Cory's engine, in process, as the admin Cory route runs it. Only the message text goes back. */
export async function runCoryCommand(command: string): Promise<CoryReply> {
  const { executeCoryCommand } = await import('../../intelligence/strategy/coryEngine');
  const out = await executeCoryCommand({ command }); // no context: the same as an admin Cory command with none (no entity scoping)
  return { message: String(out?.message ?? '').slice(0, 8000) };
}
