jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import jwt from 'jsonwebtoken';
import {
  startSchoolSignIn, approveSchoolHandoff, exchangeSchoolCode, connectPath, hashState, newCode,
  CODE_RE, CODE_TTL_MS, MAX_ATTEMPTS, WINDOW_MS, MAX_EMAILS_PER_WINDOW, EMAIL_WINDOW_MS, SCHOOL_JWT_DAYS, type HandoffStore, type StartDeps,
} from '../schoolHandoff';
import { safeNextPath } from '../../../utils/safeNextPath';

/** SE1.1 (CC-20261205-sch1): "sign in like the website" for SYNAPSE School. */

const STATE = 'b'.repeat(48);
const ATTACKER_STATE = 'c'.repeat(48);
const T0 = Date.parse('2026-12-07T15:00:00Z');

type Row = { id: string; created_at: Date; email: string; state_hash: string; expires_at: Date; approved_at: Date | null; code_hash: string | null; attempts: number; used_at: Date | null };

function memStore(): HandoffStore & { rows: Row[]; clock: number } {
  const rows: Row[] = [];
  let n = 0;
  return {
    rows, clock: T0,
    async countSince(email, since) { return rows.filter((x) => x.email === email && x.created_at > since).length; },
    async insert(r) {
      if (rows.some((x) => x.state_hash === r.state_hash)) return null;
      const id = `${String(++n).padStart(8, '0')}-0000-4000-8000-000000000000`;
      rows.push({ id, created_at: new Date((this as any).clock), ...r, approved_at: null, code_hash: null, attempts: 0, used_at: null });
      return id;
    },
    async approve(id, email, codeHash, now) {
      const r = rows.find((x) => x.id === id && x.email === email && !x.approved_at && !x.used_at && x.expires_at > now);
      if (!r) return false;
      r.approved_at = now; r.code_hash = codeHash; return true;
    },
    async pending(stateHash, now, ttl) {
      const r = rows.find((x) => x.state_hash === stateHash && !x.used_at && x.approved_at && x.approved_at.getTime() > now.getTime() - ttl);
      return r ? { id: r.id, email: r.email, code_hash: r.code_hash, attempts: r.attempts } : null;
    },
    async fail(id) { rows.find((x) => x.id === id)!.attempts++; },
    async use(id, now) { const r = rows.find((x) => x.id === id)!; if (r.used_at) return false; r.used_at = now; return true; },
  };
}
function memSessions() {
  const made: Array<{ email: string; expires_at: Date }> = [];
  return { made, async insertSession(r: { email: string; expires_at: Date }) { made.push(r); return `${String(made.length).padStart(8, '0')}-1111-4000-8000-000000000000`; } };
}
function deps(entitled: string[], sent: Array<{ email: string; next: string }>, ok = true): StartDeps {
  return { isEntitled: async (e) => entitled.includes(e), sendMagicLink: async (email, next) => { sent.push({ email, next }); return ok; } };
}

describe('start: the portal magic link, only for an entitled student', () => {
  it('an entitled email gets ONE portal magic link whose next is the connect path, and safeNextPath keeps it', async () => {
    const store = memStore(); const sent: any[] = [];
    expect(await startSchoolSignIn(' Ada@Example.com ', STATE, deps(['ada@example.com'], sent), store, T0)).toBe('sent');
    expect(sent).toEqual([{ email: 'ada@example.com', next: connectPath(store.rows[0].id) }]);
    expect(safeNextPath(sent[0].next)).toBe(sent[0].next);
    expect(store.rows[0].state_hash).toBe(hashState(STATE));
    expect(store.rows[0].state_hash).not.toContain(STATE); // only the HMAC is stored
    expect(store.rows[0].expires_at.getTime()).toBe(T0 + WINDOW_MS);
  });

  it('a free, explorer or unknown email gets refused internally, with no row and no email', async () => {
    const store = memStore(); const sent: any[] = [];
    expect(await startSchoolSignIn('free@example.com', STATE, deps([], sent), store, T0)).toBe('refused');
    expect(sent).toEqual([]); expect(store.rows).toEqual([]);
  });

  it('the same state started twice sends one email (idempotent)', async () => {
    const store = memStore(); const sent: any[] = [];
    await startSchoolSignIn('ada@example.com', STATE, deps(['ada@example.com'], sent), store, T0);
    expect(await startSchoolSignIn('ada@example.com', STATE, deps(['ada@example.com'], sent), store, T0)).toBe('sent');
    expect(sent).toHaveLength(1); expect(store.rows).toHaveLength(1);
  });

  it('caps sign-in emails at MAX_EMAILS_PER_WINDOW per address per 10 minutes (fresh states do not bypass it)', async () => {
    const store = memStore(); const sent: any[] = [];
    const d = deps(['ada@example.com'], sent);
    for (let i = 0; i < MAX_EMAILS_PER_WINDOW; i++) {
      expect(await startSchoolSignIn('ada@example.com', i.toString(16).padStart(48, '0'), d, store, T0)).toBe('sent');
    }
    expect(await startSchoolSignIn('ada@example.com', 'f'.repeat(48), d, store, T0)).toBe('throttled');
    expect(sent).toHaveLength(MAX_EMAILS_PER_WINDOW);
    store.clock = T0 + EMAIL_WINDOW_MS + 1;
    expect(await startSchoolSignIn('ada@example.com', 'f'.repeat(48), d, store, store.clock)).toBe('sent');
  });

  it('bad input is invalid before any lookup; a failed email send is "failed"', async () => {
    const store = memStore(); const sent: any[] = [];
    const isEntitled = jest.fn(async () => true);
    for (const [e, s] of [['not-an-email', STATE], ['ada@example.com', 'short'], ['ada@example.com', 'z'.repeat(48)], ['ada@example.com', 'a'.repeat(97)]]) {
      expect(await startSchoolSignIn(e, s, { isEntitled, sendMagicLink: async () => true }, store, T0)).toBe('invalid');
    }
    expect(isEntitled).not.toHaveBeenCalled();
    expect(await startSchoolSignIn('ada@example.com', STATE, deps(['ada@example.com'], sent, false), store, T0)).toBe('failed');
  });
});

async function started(store: HandoffStore & { rows: Row[] }, email = 'ada@example.com', state = STATE): Promise<string> {
  await startSchoolSignIn(email, state, deps([email], []), store, T0);
  return store.rows[store.rows.length - 1].id;
}

describe('approve: the portal session of the same person, once, in the window', () => {
  it('returns a code for the matching portal email, then never again', async () => {
    const store = memStore(); const id = await started(store);
    const first = await approveSchoolHandoff(id, 'ADA@example.com', store, T0 + 60_000);
    expect(first && CODE_RE.test(first.code)).toBe(true);
    expect(store.rows[0].code_hash).not.toBe(first!.code); // stored as an HMAC
    expect(await approveSchoolHandoff(id, 'ada@example.com', store, T0 + 61_000)).toBeNull();
  });
  it('refuses another email, a bad id, and a handoff past its window', async () => {
    const store = memStore(); const id = await started(store);
    expect(await approveSchoolHandoff(id, 'mallory@example.com', store, T0)).toBeNull();
    expect(await approveSchoolHandoff('not-a-uuid', 'ada@example.com', store, T0)).toBeNull();
    expect(await approveSchoolHandoff(id, 'ada@example.com', store, T0 + WINDOW_MS + 1)).toBeNull();
  });
});

describe('exchange: code AND state from the same row, once', () => {
  it('the right code and state give a board session once; a second use is refused', async () => {
    const store = memStore(); const sessions = memSessions(); const id = await started(store);
    const { code } = (await approveSchoolHandoff(id, 'ada@example.com', store, T0))!;
    const out = await exchangeSchoolCode(STATE, ` ${code.slice(0, 4).toLowerCase()} ${code.slice(4)} `, store, sessions, T0 + 1000);
    expect(out && out.email).toBe('ada@example.com');
    const payload = jwt.verify(out!.token, 'test-secret') as any;
    expect(payload.role).toBe('board');
    expect(payload.exp - payload.iat).toBe(SCHOOL_JWT_DAYS * 86400);
    expect(sessions.made).toHaveLength(1);
    expect(await exchangeSchoolCode(STATE, code, store, sessions, T0 + 2000)).toBeNull();
    expect(sessions.made).toHaveLength(1);
  });

  it('a wrong state, an expired code and too many wrong tries are all refused', async () => {
    const store = memStore(); const sessions = memSessions(); const id = await started(store);
    const { code } = (await approveSchoolHandoff(id, 'ada@example.com', store, T0))!;
    expect(await exchangeSchoolCode('d'.repeat(48), code, store, sessions, T0)).toBeNull();
    expect(await exchangeSchoolCode(STATE, code, store, sessions, T0 + CODE_TTL_MS + 1)).toBeNull();
    const wrong = code === 'AAAAAAAA' ? 'BBBBBBBB' : 'AAAAAAAA';
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await exchangeSchoolCode(STATE, wrong, store, sessions, T0 + 1000)).toBeNull();
    expect(await exchangeSchoolCode(STATE, code, store, sessions, T0 + 1000)).toBeNull(); // right code, but locked out
    expect(sessions.made).toEqual([]);
  });

  it('before approval there is nothing to exchange', async () => {
    const store = memStore(); await started(store);
    expect(await exchangeSchoolCode(STATE, newCode(), store, memSessions(), T0)).toBeNull();
  });

  it('PHISHING: an attacker who started a sign-in with the victim\'s email never gets the victim\'s session', async () => {
    const store = memStore(); const sessions = memSessions();
    // The attacker starts with the victim's email and their OWN state; the victim receives a real portal email.
    const attackerRow = await started(store, 'victim@example.com', ATTACKER_STATE);
    // The victim clicks it: their own browser approves and receives the code. The attacker never sees this response.
    const { code } = (await approveSchoolHandoff(attackerRow, 'victim@example.com', store, T0 + 30_000))!;
    // Holding only the state, every code the attacker can guess fails, and the row locks after MAX_ATTEMPTS.
    for (let i = 0; i < MAX_ATTEMPTS + 3; i++) {
      const guess = newCode();
      if (guess === code) continue;
      expect(await exchangeSchoolCode(ATTACKER_STATE, guess, store, sessions, T0 + 31_000)).toBeNull();
    }
    expect(await exchangeSchoolCode(ATTACKER_STATE, code, store, sessions, T0 + 31_000)).toBeNull();
    // And the victim's own VS Code (a different state) cannot use a code minted for someone else's row either.
    expect(await exchangeSchoolCode(STATE, code, store, sessions, T0 + 31_000)).toBeNull();
    expect(sessions.made).toEqual([]);
  });
});

describe('sqlHandoffStore.use: the attempt cap is enforced atomically at redeem time', () => {
  it('only redeems an unused row still under MAX_ATTEMPTS, in one conditional UPDATE', async () => {
    const { sqlHandoffStore, MAX_ATTEMPTS } = await import('../schoolHandoff');
    mockQuery.mockResolvedValueOnce([[]]);
    expect(await sqlHandoffStore.use('h1', new Date())).toBe(false);
    const [sql, opts] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/used_at IS NULL AND attempts < :max RETURNING id/);
    expect(opts.replacements).toMatchObject({ id: 'h1', max: MAX_ATTEMPTS });
  });
});
