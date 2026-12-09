jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockAuditCreate = jest.fn().mockResolvedValue({});
jest.mock('../../models/AuditLog', () => ({ __esModule: true, default: { create: (...a: unknown[]) => mockAuditCreate(...a) } }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { auditMiddleware } from '../../middlewares/auditMiddleware';
import { isSecretKey, REDACTED } from '../../middlewares/auditRedaction';
import DiscordOfficeBot from '../../models/DiscordOfficeBot';
import { discordOfficeBotRoutes, type GatewayView } from '../admin/discordOfficeBotRoutes';
import type { BotDeps, BotRow } from '../../services/discord/officeBotConfig';

/** WC2.0: the owner-only bot form through the REAL auditMiddleware; the token never leaves the vault in any shape. */
const TOKEN = 'fake-office-bot-secret-for-tests_' + 'x'.repeat(24) + '-wxyz'; // NOT token-shaped, so secret scanners stay quiet; matches the 50-100 char rule
const GUILD = '123456789012345678', PATH = '/api/admin/discord-office-bot';
const bearer = (email: string, role = 'admin') => 'Bearer ' + jwt.sign({ sub: 'u1', email, role }, 'test-secret');
const OWNER = bearer('ali@colaberry.com'), ADMIN = bearer('kes@colaberry.com');

let rows: BotRow[] = [], available = true;
const fetchMock = jest.fn(async (url: string): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> => ({ ok: true, status: 200, json: async () => (String(url).includes('@me') ? { username: 'OfficeBot' } : { name: 'Colaberry' }) }));
const deps = (): BotDeps => ({
  store: { get: async () => rows[0] ?? null, put: async (r) => { rows = [r]; }, clear: async () => { const h = rows.length > 0; rows = []; return h; } },
  vault: { available: () => available,
    seal: (plain) => ({ ciphertext: Buffer.from(plain).toString('base64').split('').reverse().join(''), iv: 'iv', auth_tag: 'tag', wrapped_data_key: 'wk', key_id: 'k1', encrypted_at: 'x' }),
    open: (rec) => Buffer.from(rec.ciphertext.split('').reverse().join(''), 'base64').toString() },
  fetch: fetchMock as unknown as typeof fetch, now: () => new Date('2026-12-08T15:00:00Z'),
});
const restartMock = jest.fn(async (): Promise<unknown> => 'dormant');
let gatewayView: GatewayView = { state: 'dormant', closeCode: null };
const gatewayMock = jest.fn(async () => gatewayView);
const app = () => { const a = express(); a.use(express.json()); a.use(auditMiddleware); a.use(discordOfficeBotRoutes(deps, restartMock, gatewayMock)); return a; };
const flush = () => new Promise((r) => setImmediate(r));
let logSpy: jest.SpyInstance, errSpy: jest.SpyInstance;
beforeEach(() => { rows = []; available = true; gatewayView = { state: 'dormant', closeCode: null }; jest.clearAllMocks(); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { logSpy.mockRestore(); errSpy.mockRestore(); });

describe('auth', () => {
  it('401 without a token, 403 for an admin who is not the owner, on every route; nothing stored', async () => {
    for (const [m, p] of [['get', PATH], ['put', PATH], ['delete', PATH], ['post', PATH + '/test']] as const) {
      expect((await request(app())[m](p).send({ botSecret: TOKEN, guildId: GUILD })).status).toBe(401);
      expect((await request(app())[m](p).set('Authorization', ADMIN).send({ botSecret: TOKEN, guildId: GUILD })).status).toBe(403);
    }
    expect(rows).toHaveLength(0);
  });
});

describe('the form', () => {
  it('WC3.3-a: a save with an intern role id stores and returns it; a save without it stores null; GET agrees', async () => {
    const ROLE = '345678901234567890';
    const s = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD, internRoleId: ROLE });
    expect(s.status).toBe(200); expect(s.body.internRoleId).toBe(ROLE); expect(rows[0].internRoleId).toBe(ROLE);
    expect((await request(app()).get(PATH).set('Authorization', OWNER)).body.internRoleId).toBe(ROLE);
    const t = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect(t.body.internRoleId).toBeNull(); expect(rows).toHaveLength(1); expect(rows[0].internRoleId).toBeNull();
  });
  it('WC3.3-a: a bad intern role id is 400 with nothing stored; the strict schema still rejects unknown fields', async () => {
    for (const internRoleId of ['123', '1'.repeat(21), 'abcdefghijklmnopqr', '', 12345678901234567890, null]) {
      const r = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD, internRoleId });
      expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError');
    }
    for (const extra of [{ internRole: '345678901234567890' }, { interns: true }]) {
      expect((await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD, ...extra })).status).toBe(400);
    }
    expect(rows).toHaveLength(0);
    for (const id of ['1'.repeat(17), '9'.repeat(20)]) expect((await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD, internRoleId: id })).status).toBe(200);
  });

  it('WC3.1b: GET shows a refused token (failed_auth, 4004) and a bad intents setting (failed_config, 4014); PUT/DELETE bodies unchanged', async () => {
    await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    gatewayView = { state: 'failed_auth', closeCode: 4004 };
    const g = await request(app()).get(PATH).set('Authorization', OWNER);
    expect(g.status).toBe(200); expect(g.body.gateway).toEqual({ state: 'failed_auth', closeCode: 4004 });
    expect(JSON.stringify(g.body)).not.toContain(TOKEN);
    gatewayView = { state: 'failed_config', closeCode: 4014 };
    expect((await request(app()).get(PATH).set('Authorization', OWNER)).body.gateway).toEqual({ state: 'failed_config', closeCode: 4014 });
    const p = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect(p.body).not.toHaveProperty('gateway');
  });
  it('WC3.1b: a gateway state outside the contract fails loud outside production (a 500, never sent as is)', async () => {
    gatewayView = { state: 'exploded' as never, closeCode: null };
    const r = await request(app()).get(PATH).set('Authorization', OWNER);
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('exploded');
  });

  it('save → status shows last 4, server and time; GET agrees; save twice = one row; clear empties', async () => {
    const s = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect(s.status).toBe(200); expect(s.body).toEqual({ saved: true, last4: 'wxyz', savedAt: '2026-12-08T15:00:00.000Z', guildId: GUILD, internRoleId: null });
    expect((await request(app()).get(PATH).set('Authorization', OWNER)).body).toEqual({ ...s.body, gateway: { state: 'dormant', closeCode: null } });
    await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect(rows).toHaveLength(1); expect(rows[0].savedBy).toBe('ali@colaberry.com');
    expect((await request(app()).delete(PATH).set('Authorization', OWNER)).body).toEqual({ saved: false, last4: null, savedAt: null, guildId: null, internRoleId: null });
    expect(rows).toHaveLength(0);
  });
  it('400 with nothing stored for a bad token, a bad server id, a missing field, or a bare `token` field', async () => {
    for (const body of [{ botSecret: 'short', guildId: GUILD }, { botSecret: TOKEN + ' ', guildId: GUILD }, { botSecret: TOKEN, guildId: '12' }, { botSecret: TOKEN },
      { token: TOKEN, guildId: GUILD }, { botSecret: TOKEN, guildId: GUILD, token: TOKEN }]) {
      expect((await request(app()).put(PATH).set('Authorization', OWNER).send(body)).status).toBe(400);
    }
    expect(rows).toHaveLength(0);
  });
  it('vault unavailable → 503, nothing stored', async () => {
    available = false;
    const r = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect(r.status).toBe(503); expect(r.body.error_class).toBe('VaultUnavailable'); expect(rows).toHaveLength(0);
  });
  it('test: ok with the names; 401 from Discord → 502 refused; nothing saved → 409', async () => {
    expect((await request(app()).post(PATH + '/test').set('Authorization', OWNER)).status).toBe(409);
    await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    expect((await request(app()).post(PATH + '/test').set('Authorization', OWNER)).body).toEqual({ ok: true, botName: 'OfficeBot', guildName: 'Colaberry' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    const bad = await request(app()).post(PATH + '/test').set('Authorization', OWNER);
    expect(bad.status).toBe(502); expect(bad.body).toEqual({ error: 'The bot token was refused.', error_class: 'AuthError' });
  });
});

describe('WC3.1: save and clear restart the office gateway', () => {
  it('a save and a clear each restart it once; a refused or failed write does not; GET and Test never do', async () => {
    expect((await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD })).status).toBe(200);
    expect(restartMock).toHaveBeenCalledTimes(1);
    await request(app()).get(PATH).set('Authorization', OWNER);
    await request(app()).post(PATH + '/test').set('Authorization', OWNER);
    expect(restartMock).toHaveBeenCalledTimes(1);
    expect((await request(app()).delete(PATH).set('Authorization', OWNER)).status).toBe(200);
    expect(restartMock).toHaveBeenCalledTimes(2);
    await request(app()).put(PATH).set('Authorization', OWNER).send({ token: TOKEN, guildId: GUILD });
    await request(app()).put(PATH).set('Authorization', ADMIN).send({ botSecret: TOKEN, guildId: GUILD });
    available = false;
    expect((await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD })).status).toBe(503);
    expect(restartMock).toHaveBeenCalledTimes(2);
  });
  it('a restart that fails still answers the save, with one warn line carrying only its class', async () => {
    restartMock.mockRejectedValueOnce(Object.assign(new Error('boom ' + TOKEN), { name: 'SequelizeConnectionError' }));
    expect((await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD })).status).toBe(200);
    await flush();
    const lines = logSpy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('discord_gateway_restart_failed'));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ level: 'warn', error_class: 'SequelizeConnectionError' });
    expect(lines[0]).not.toContain(TOKEN);
  });
});

describe('leak test: the token string appears nowhere', () => {
  it('pins the redaction rule the field name relies on', () => {
    expect(isSecretKey('botSecret')).toBe(true);
    expect(isSecretKey('token')).toBe(false); // why the field is not called token, and why the schema refuses it
    expect(REDACTED).toBe('[redacted]');
  });

  it('responses, the row as JSON, every log line and the audit row (written by the real auditMiddleware) never carry it', async () => {
    const bodies: string[] = [];
    const save = await request(app()).put(PATH).set('Authorization', OWNER).send({ botSecret: TOKEN, guildId: GUILD });
    bodies.push(save.text);
    bodies.push((await request(app()).get(PATH).set('Authorization', OWNER)).text);
    bodies.push((await request(app()).post(PATH + '/test').set('Authorization', OWNER)).text);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ message: 'bad ' + TOKEN }) });
    bodies.push((await request(app()).post(PATH + '/test').set('Authorization', OWNER)).text);
    await flush();
    // The audit row of the successful save: written (2xx), with the field redacted in lowercase.
    const saveAudit = mockAuditCreate.mock.calls.map((c) => c[0]).find((r) => r.action === 'update');
    expect(saveAudit).toBeDefined();
    expect(saveAudit.new_values).toEqual({ botSecret: '[redacted]', guildId: GUILD });
    // The row as a model instance would serialise it.
    const asModel = DiscordOfficeBot.build({ id: 1, ciphertext: rows[0].ciphertext, iv: rows[0].iv, auth_tag: rows[0].auth_tag, wrapped_data_key: rows[0].wrapped_data_key,
      key_id: rows[0].key_id, last4: rows[0].last4, guild_id: rows[0].guildId, saved_at: rows[0].savedAt, saved_by: rows[0].savedBy });
    const json = asModel.toJSON();
    expect(json).not.toHaveProperty('ciphertext'); expect(json).not.toHaveProperty('wrapped_data_key');
    const everything = [...bodies, JSON.stringify(json), JSON.stringify(rows), JSON.stringify(mockAuditCreate.mock.calls), JSON.stringify(logSpy.mock.calls), JSON.stringify(errSpy.mock.calls)].join('\n');
    expect(everything).not.toContain(TOKEN);
  });

  it('a 400 writes no audit row at all, so a stray `token` field never reaches audit_logs', async () => {
    await request(app()).put(PATH).set('Authorization', OWNER).send({ token: TOKEN, guildId: GUILD }); await flush();
    expect(mockAuditCreate).not.toHaveBeenCalled();
  });
});
