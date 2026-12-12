/**
 * BE4.1 (BCE-21): one-click email decisions. The store below is in memory but keeps the real store's contract:
 * claim is a single conditional flip (used_at null and not expired), release only undoes a claim with no outcome.
 * The approval queue is faked so these tests prove the token rules; the queue's own behavior is tested in BE2.1.
 */
import express from 'express';
import request from 'supertest';
import {
  decideActionToken, DEFAULT_TTL_MS, hashToken, inspectActionToken, mintActionToken, TOKEN_RE,
  type DecisionDeps, type TokenRow, type TokenStore,
} from '../../services/brandContent/actionTokens';
import { brandContentActionRoutes } from '../brandContentActionRoutes';
import { appUrlFromEnv, mountBrandContentPublic } from '../admin/brandContentMount';

const NOW = new Date('2026-12-14T15:00:00Z');
const BRAND = 'b0000000-0000-4000-8000-000000000001';
const SLOT = 's0000000-0000-4000-8000-000000000001';
const ITEM = 'i0000000-0000-4000-8000-000000000001';
const ALI = { adminId: 'a0000000-0000-4000-8000-000000000001', email: 'approver@example.com' };

function memoryStore() {
  const rows: Array<TokenRow & { token_hash: string }> = [];
  const store: TokenStore = {
    async insert(r) { const id = `t${rows.length + 1}`; rows.push({ ...r, id, used_at: null, outcome: null }); return id; },
    async findByHash(h) { const r = rows.find((x) => x.token_hash === h); return r ? { ...r } : null; },
    async claim(id, now) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.used_at || r.expires_at.getTime() <= now.getTime()) return false;
      r.used_at = now;
      return true;
    },
    async finish(id, outcome) { const r = rows.find((x) => x.id === id); if (r) r.outcome = outcome; },
    async release(id) { const r = rows.find((x) => x.id === id); if (r && r.outcome === null) r.used_at = null; },
  };
  return { store, rows };
}

function setup(over: Partial<DecisionDeps> = {}) {
  const { store, rows } = memoryStore();
  const state = { revision: 3, itemId: ITEM as string | null, approver: true };
  const approve = jest.fn(async () => ({ already: false }));
  const skip = jest.fn(async () => ({ already: false }));
  const deps: DecisionDeps = {
    store,
    current: async (brandId, slotId) => (brandId === BRAND && slotId === SLOT ? { itemId: state.itemId, revision: state.revision } : null),
    isApprover: async () => state.approver,
    approve, skip,
    ...over,
  };
  const mint = (action: 'approve' | 'skip' | 'edit' = 'approve', revision = 3, notAfter?: Date) =>
    mintActionToken({ brandId: BRAND, slotId: SLOT, itemId: ITEM, revision, action, actor: ALI, notAfter }, store, NOW);
  return { deps, rows, state, approve, skip, mint };
}

const app = (deps: DecisionDeps, now = () => NOW, perMinute = 30) => {
  const a = express();
  a.use(brandContentActionRoutes({ deps: () => deps, appUrl: () => 'https://app.example', now, perMinute }));
  return a;
};

describe('minting', () => {
  it('returns a 43-character url-safe token and stores only its sha256', async () => {
    const { rows, mint } = setup();
    const raw = await mint();
    expect(raw).toMatch(TOKEN_RE);
    expect(rows[0].token_hash).toBe(hashToken(raw));
    expect(JSON.stringify(rows)).not.toContain(raw);
    expect(rows[0]).toMatchObject({ revision: 3, action: 'approve', slot_id: SLOT, actor_admin_id: ALI.adminId });
  });

  it('expires after 48 hours, or sooner when the approval cutoff comes first', async () => {
    const { rows, mint } = setup();
    await mint();
    expect(rows[0].expires_at.getTime()).toBe(NOW.getTime() + DEFAULT_TTL_MS);
    const cutoff = new Date(NOW.getTime() + 3_600_000);
    await mint('approve', 3, cutoff);
    expect(rows[1].expires_at).toEqual(cutoff);
  });
});

describe('GET changes nothing', () => {
  it('shows the confirm page with a button, and writes nothing (no claim, no decision)', async () => {
    const { deps, rows, approve, mint } = setup();
    const raw = await mint();
    const before = JSON.stringify(rows);
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app(deps)).get(`/api/content-action/${raw}`);
      expect(res.status).toBe(200);
      expect(res.text).toContain('Approve this post?');
      expect(res.text).toContain('<form method="post">');
    }
    expect(JSON.stringify(rows)).toBe(before);
    expect(approve).not.toHaveBeenCalled();
  });

  it('sends no-store, no-referrer and noindex (the token is in the URL)', async () => {
    const { deps, mint } = setup();
    const res = await request(app(deps)).get(`/api/content-action/${await mint()}`);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-robots-tag']).toContain('noindex');
    expect(res.text).not.toMatch(/<script/i);
  });
});

describe('POST decides once', () => {
  it('approve: decides through the approval queue at the token revision, as the approver', async () => {
    const { deps, rows, approve, mint } = setup();
    const raw = await mint();
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('Approved and scheduled');
    expect(approve).toHaveBeenCalledWith(BRAND, SLOT, 3, ALI, NOW);
    expect(rows[0]).toMatchObject({ used_at: NOW, outcome: 'approved' });
  });

  it('skip: decides through the approval queue', async () => {
    const { deps, skip, rows, mint } = setup();
    const res = await request(app(deps)).post(`/api/content-action/${await mint('skip')}`);
    expect(res.status).toBe(200);
    expect(skip).toHaveBeenCalledWith(BRAND, SLOT, ALI);
    expect(rows[0].outcome).toBe('skipped');
  });

  it('reuse is refused: the second POST is 410 and nothing runs twice', async () => {
    const { deps, approve, mint } = setup();
    const raw = await mint();
    await request(app(deps)).post(`/api/content-action/${raw}`);
    const again = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(again.status).toBe(410);
    expect(again.text).toContain('already used');
    expect(approve).toHaveBeenCalledTimes(1);
    const get = await request(app(deps)).get(`/api/content-action/${raw}`);
    expect(get.status).toBe(410);
    expect(get.text).not.toContain('<form'); // a used link never shows a live button
  });

  it('concurrent double POST: exactly one decision', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const approve = jest.fn(async () => { await gate; return { already: false }; });
    const { deps, mint } = setup({ approve });
    const raw = await mint();
    const both = Promise.all([decideActionToken(raw, deps, NOW), decideActionToken(raw, deps, NOW)]);
    setTimeout(release, 5);
    const results = await both;
    expect(results.map((r) => r.status).sort()).toEqual(['done', 'used']);
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('expiry is enforced on GET and POST', async () => {
    const { deps, approve, mint } = setup();
    const raw = await mint();
    const later = () => new Date(NOW.getTime() + DEFAULT_TTL_MS);
    expect((await request(app(deps, later)).get(`/api/content-action/${raw}`)).status).toBe(410);
    const res = await request(app(deps, later)).post(`/api/content-action/${raw}`);
    expect(res.status).toBe(410);
    expect(res.text).toContain('expired');
    expect(approve).not.toHaveBeenCalled();
  });

  it('a revision 3 token cannot approve revision 4', async () => {
    const { deps, state, approve, rows, mint } = setup();
    const raw = await mint('approve', 3);
    state.revision = 4;
    const claim = jest.spyOn(deps.store, 'claim');
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(claim).not.toHaveBeenCalled(); // refused before the claim, not claimed then released
    expect(res.status).toBe(409);
    expect(res.text).toContain('revision 3');
    expect(res.text).toContain('revision 4');
    expect(approve).not.toHaveBeenCalled();
    expect(rows[0].used_at).toBeNull();
  });

  it('a token for a post that left its slot is stale too', async () => {
    const { deps, state, approve, mint } = setup();
    const raw = await mint();
    state.itemId = 'other';
    const claim = jest.spyOn(deps.store, 'claim');
    expect((await decideActionToken(raw, deps, NOW)).status).toBe('stale');
    expect(claim).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
  });

  it('a malformed token never reaches the database', async () => {
    const { deps } = setup();
    const find = jest.spyOn(deps.store, 'findByHash');
    for (const t of ['short', 'x'.repeat(42) + '!', 'y'.repeat(44)]) expect((await inspectActionToken(t, deps, NOW)).status).toBe('unknown');
    expect(find).not.toHaveBeenCalled();
  });

  it('a forged or malformed token is refused without a lookup that could match', async () => {
    const { deps, approve, mint } = setup();
    const real = await mint();
    const forged = `${real.slice(0, 42)}${real[42] === 'A' ? 'B' : 'A'}`;
    for (const t of [forged, 'short', 'x'.repeat(43).replace(/x/, '$')]) {
      const res = await request(app(deps)).post(`/api/content-action/${encodeURIComponent(t)}`);
      expect([400, 404]).toContain(res.status);
      expect(res.text).toContain('not valid');
    }
    expect(approve).not.toHaveBeenCalled();
  });

  it('only the current approver: a token minted for a former approver decides nothing', async () => {
    const { deps, state, approve, mint } = setup();
    const raw = await mint();
    state.approver = false;
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.status).toBe(403);
    expect(approve).not.toHaveBeenCalled();
  });

  it('edit tokens open the queue and never decide', async () => {
    const { deps, approve, skip, rows, mint } = setup();
    const raw = await mint('edit');
    const get = await request(app(deps)).get(`/api/content-action/${raw}`);
    expect(get.text).toContain('https://app.example/admin/marketing/brand-engine');
    expect(get.text).not.toContain('<form');
    const post = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(post.text).toContain('Edit the post');
    expect(post.text).not.toContain('<form');
    expect(approve).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    expect(rows[0].used_at).toBeNull();
  });

  it('a failed decision releases the token, shows the reason, and a retry can succeed', async () => {
    const approve = jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('No connected LinkedIn account.'), { name: 'WorkflowError', errorClass: 'NoAccount' }))
      .mockResolvedValueOnce({ already: false });
    const { deps, rows, mint } = setup({ approve });
    const raw = await mint();
    const first = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(first.status).toBe(409);
    expect(first.text).toContain('No connected LinkedIn account.');
    expect(rows[0].used_at).toBeNull();
    const second = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(second.status).toBe(200);
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it('an unexpected error shows a generic line, never its internal text, and releases the token', async () => {
    const approve = jest.fn().mockRejectedValueOnce(Object.assign(new Error('relation content_items: connection refused at 10.0.0.7'), { errorClass: 'UpstreamUnavailable' }));
    const { deps, rows, mint } = setup({ approve });
    const raw = await mint();
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.text).toContain('Something went wrong on our side.');
    expect(res.text).not.toContain('10.0.0.7');
    expect(res.text).not.toContain('connection refused');
    expect(rows[0].used_at).toBeNull();
  });

  it.each(['approve', 'skip'] as const)('a %s token is stale when the post is edited between the look and the claim', async (action) => {
    const { deps, rows, state, approve, skip, mint } = setup();
    const raw = await mint(action);
    let calls = 0;
    const current = deps.current;
    deps.current = async (b, s) => { calls += 1; const v = await current(b, s); if (calls === 2) state.revision = 4; return calls >= 2 && v ? { ...v, revision: 4 } : v; };
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.status).toBe(409);
    expect(approve).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    expect(rows[0].used_at).toBeNull();
  });

  it('a bare Error is logged with a stable class, never "Error"', async () => {
    const approve = jest.fn().mockRejectedValueOnce(new Error('boom'));
    const { deps, mint } = setup({ approve });
    const events: Array<[string, Record<string, unknown>]> = [];
    deps.log = (event, context) => { events.push([event, context]); };
    const raw = await mint();
    await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(events.find(([e]) => e === 'brand_action_token_failed')?.[1]).toMatchObject({ error_class: 'UpstreamUnavailable' });
  });

  it('a failed re-read after the claim is an error, not a stale post: logged with its class, released, nothing decided', async () => {
    const { deps, rows, approve, mint } = setup();
    const raw = await mint();
    let calls = 0;
    const current = deps.current;
    deps.current = async (b, s) => { calls += 1; if (calls === 2) throw Object.assign(new Error('read timeout at 10.0.0.7'), { errorClass: 'TimeoutError' }); return current(b, s); };
    const events: Array<[string, Record<string, unknown>, string | undefined]> = [];
    deps.log = (event, context, level) => { events.push([event, context, level]); };
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.text).toContain('Something went wrong on our side.');
    expect(res.text).not.toContain('10.0.0.7');
    expect(res.text).not.toContain('The post has changed');
    expect(approve).not.toHaveBeenCalled();
    expect(rows[0].used_at).toBeNull();
    const failed = events.find(([e]) => e === 'brand_action_token_reread_failed');
    expect(failed?.[1]).toMatchObject({ error_class: 'TimeoutError' });
    expect(failed?.[2]).toBe('error');
  });

  it('an error inside the route is a classified 500 page, not a crash, and no token text is logged', async () => {
    const { deps, mint } = setup({ isApprover: async () => { throw Object.assign(new Error('db down'), { name: 'UpstreamUnavailable' }); } });
    const raw = await mint();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request(app(deps)).post(`/api/content-action/${raw}`);
    expect(res.status).toBe(500);
    expect(spy.mock.calls.flat().join(' ')).toContain('"error_class":"UpstreamUnavailable"');
    expect(spy.mock.calls.flat().join(' ')).not.toContain(raw);
    spy.mockRestore();
  });
});

describe('rate limit and mounting', () => {
  it('answers 429 past the per-minute limit', async () => {
    const { deps, mint } = setup();
    const raw = await mint();
    const a = app(deps, () => NOW, 3);
    for (let i = 0; i < 3; i += 1) expect((await request(a).get(`/api/content-action/${raw}`)).status).toBe(200);
    expect((await request(a).get(`/api/content-action/${raw}`)).status).toBe(429);
  });

  it('POST is rate limited too (429), and the limited request decides nothing', async () => {
    const { deps, approve, mint } = setup();
    const a = app(deps, () => NOW, 2);
    const raw = await mint();
    await request(a).get(`/api/content-action/${raw}`);
    await request(a).get(`/api/content-action/${raw}`);
    expect((await request(a).post(`/api/content-action/${raw}`)).status).toBe(429);
    expect(approve).not.toHaveBeenCalled();
  });

  it('is mounted only while the engine flag is on', () => {
    const use = jest.fn();
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(mountBrandContentPublic({ use } as never, {})).toBe(false);
    expect(use).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(' ')).toContain('"surface":"public_routes"');
    expect(mountBrandContentPublic({ use } as never, { BRAND_CONTENT_ENGINE_ENABLED: 'true' })).toBe(true);
    expect(use).toHaveBeenCalledTimes(1);
    log.mockRestore();
    expect(appUrlFromEnv({ FRONTEND_URL: 'https://x.example///' })).toBe('https://x.example');
  });

  it('inspect alone never writes, whatever the state', async () => {
    const { deps, rows, mint, state } = setup();
    const raw = await mint();
    const before = JSON.stringify(rows);
    state.revision = 9;
    await inspectActionToken(raw, deps, NOW);
    await inspectActionToken(raw, deps, new Date(NOW.getTime() + DEFAULT_TTL_MS * 2));
    await inspectActionToken('garbage', deps, NOW);
    expect(JSON.stringify(rows)).toBe(before);
  });
});
