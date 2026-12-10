/**
 * Stop-guard R3 (X5 Skool row, D7): POST /api/admin/skool/responses/:id/release-hold is the
 * person's release for a held Skool post. 409 during a stop (before any read); 404 for a
 * missing row; 409 for a row that is not held or not approved; 200 clears ONLY the hold keys.
 */
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: 'test-secret', nodeEnv: 'test' } }));
const mockStrict = jest.fn();
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActive: jest.fn(async () => false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));
const mockFindByPk = jest.fn();
jest.mock('../../../models', () => ({ SkoolResponse: { findByPk: (...a: unknown[]) => mockFindByPk(...a) } }));

import skoolHoldRoutes from '../skoolHoldRoutes';

const ID = '22222222-2222-4222-8222-222222222222';
const URL = `/api/admin/skool/responses/${ID}/release-hold`;
const adminToken = () => jwt.sign({ sub: 'admin-1', email: 'admin@example.com', role: 'admin' }, 'test-secret');
const app = () => { const a = express(); a.use(express.json()); a.use(skoolHoldRoutes); return a; };
const call = (token: string | null = adminToken(), url = URL) => {
  const r = request(app()).post(url);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};
const HOLD = { kill_switch_hold: true, kill_switch_hold_cause: 'flag_on', kill_switch_held_at: '2026-12-08T00:00:00.000Z' };
function row(post_status: string, metadata: Record<string, unknown> | null) {
  const r: any = { id: ID, post_status, metadata };
  r.update = jest.fn(async (p: Record<string, unknown>) => Object.assign(r, p));
  return r;
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  mockStrict.mockReset();
  mockFindByPk.mockReset();
  spies = (['warn', 'error', 'log'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

describe('during a stop', () => {
  it.each([
    ['on', () => mockStrict.mockResolvedValue(true), 'flag_on'],
    ['unreadable', () => mockStrict.mockRejectedValue(new Error('db down')), 'unreadable'],
  ])('flag %s -> 409 blocked, no read', async (_n, arrange, reason) => {
    arrange();
    const res = await call();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ blocked: true, reason });
    expect(mockFindByPk).not.toHaveBeenCalled();
  });
});

describe('with the flag off', () => {
  beforeEach(() => mockStrict.mockResolvedValue(false));

  it('200: clears exactly the three hold keys and keeps everything else', async () => {
    const r = row('approved', { ...HOLD, error: 'kept', source: 'gate' });
    mockFindByPk.mockResolvedValue(r);
    const res = await call();
    expect(res.status).toBe(200);
    expect(r.update).toHaveBeenCalledTimes(1);
    expect(r.metadata).toEqual({ error: 'kept', source: 'gate' });
    expect(r.post_status).toBe('approved');
  });

  it('404 for a missing row', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
  });

  it('409 for an approved row without the marker (null or empty metadata)', async () => {
    for (const md of [null, {}, { kill_switch_hold: false }]) {
      const r = row('approved', md);
      mockFindByPk.mockResolvedValue(r);
      expect((await call()).status).toBe(409);
      expect(r.update).not.toHaveBeenCalled();
    }
  });

  it('409 for a marked row that is not approved', async () => {
    const r = row('posted', { ...HOLD });
    mockFindByPk.mockResolvedValue(r);
    expect((await call()).status).toBe(409);
    expect(r.update).not.toHaveBeenCalled();
  });

  it('400 for a non-UUID id, no read', async () => {
    expect((await call(adminToken(), '/api/admin/skool/responses/not-a-uuid/release-hold')).status).toBe(400);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });
});

describe('auth', () => {
  beforeEach(() => mockStrict.mockResolvedValue(false));

  it('401 without a token', async () => {
    expect((await call(null)).status).toBe(401);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  it('403 for a non-admin role', async () => {
    const t = jwt.sign({ sub: 'u-1', email: 'u@example.com', role: 'participant' }, 'test-secret');
    expect((await call(t)).status).toBe(403);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });
});
