import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { ensureSynapseConnectSchema } from '../../../db/ensureSynapseConnectSchema';
import { seedSynapseConnect } from '../../../db/synapseConnectSeeds';
import { fakeDb } from '../../../db/__tests__/synapseConnectFakeDb';
import { CONNECT_ADMIN_BASE, createConnectAdminRouter } from '../../../routes/admin/connectRoutes';
import { correlationIdFrom, logConnect } from '../connectLog';
import { mountSynapseConnect } from '../mount';
import type { Deps } from '../leadSourceService';
import { memoryStore } from './memoryLeadSourceStore';

/**
 * SC1.4 checkpoint, NF-6: every structured log event the SC1 group writes carries a correlation_id. Boot runs (schema
 * ensure and seeds) share one id per run; requests log the id they answer with in X-Correlation-ID. The assertions read
 * every console line, not only the events a test expects, so a new log line without an id fails here.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let spies: jest.SpyInstance[] = [];

beforeEach(() => {
  spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

/** Every line written as Synapse Connect JSON, across log, warn and error. Fails on a synapse-connect line that is not JSON. */
function connectLines(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const spy of spies) {
    for (const call of spy.mock.calls) {
      const raw = String(call[0]);
      if (!raw.includes('synapse')) continue;
      const line = JSON.parse(raw) as Record<string, unknown>;
      if (line.service === 'synapse-connect') out.push(line);
    }
  }
  return out;
}

describe('connectLog', () => {
  it('passes a plain caller id through and mints a UUID for anything else', () => {
    expect(correlationIdFrom('abc-123-DEF-456')).toBe('abc-123-DEF-456');
    for (const bad of [undefined, '', 'short', 'a'.repeat(65), 'has space here', 'x"}{"level":"info', 'id\nforged']) {
      expect(correlationIdFrom(bad)).toMatch(UUID);
    }
  });

  it('writes one JSON line with the id, and level picks the stream', () => {
    logConnect({ level: 'warn', event: 'e', correlationId: 'cid-12345678', outcome: 'failure', errorClass: 'AuthError', durationMs: 4 });
    const [, warn] = spies;
    expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({
      level: 'warn', service: 'synapse-connect', event: 'e', correlation_id: 'cid-12345678', outcome: 'failure', error_class: 'AuthError', duration_ms: 4,
    });
  });
});

describe('boot: schema ensure and seeds', () => {
  it('every line of one run, success and failure, carries the same UUID; the next run gets a new one', async () => {
    await ensureSynapseConnectSchema(fakeDb({ failIndex: 'uq_connect_contacts_capture_id', failSeed: 'entry_points' }).query);
    const first = connectLines();
    expect(first.length).toBeGreaterThanOrEqual(4);
    expect(new Set(first.map((l) => l.level))).toEqual(new Set(['info', 'warn', 'error']));
    const ids = new Set(first.map((l) => l.correlation_id));
    expect(ids.size).toBe(1);
    const [id] = [...ids];
    expect(id).toMatch(UUID);

    spies.forEach((s) => s.mockClear());
    await ensureSynapseConnectSchema(fakeDb().query);
    const second = connectLines();
    expect(second.map((l) => l.event)).toEqual(['synapse_connect_schema_ensured']);
    expect(second[0].correlation_id).toMatch(UUID);
    expect(second[0].correlation_id).not.toBe(id);
    expect(second[0].duration_ms).toEqual(expect.any(Number));
  });

  it('the seed run called on its own still logs an id', async () => {
    await seedSynapseConnect(fakeDb({ failSeed: 'lead_sources' }).query);
    const lines = connectLines();
    expect(lines.length).toBeGreaterThan(0);
    lines.forEach((l) => expect(l.correlation_id).toMatch(UUID));
  });
});

describe('requests: the admin routes', () => {
  const ALI = `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'ali@colaberry.com', role: 'super_admin', mgmt_role: 'owner' }, env.jwtSecret)}`;
  const RAM = `Bearer ${jwt.sign({ sub: '22222222-2222-4222-8222-222222222222', email: 'ram@colaberry.com', role: 'super_admin' }, env.jwtSecret)}`;

  function appWith() {
    const store = memoryStore();
    const deps: Deps = { store, now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'cod222' };
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps) }, true);
    return { app, store };
  }

  it('info, warn and error lines each log the id the response carries', async () => {
    const { app, store } = appWith();
    const created = await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send({ name: 'Dallas AI Summit', kind: 'event' });
    const refused = await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', RAM);
    store.list = async () => { throw new Error('connection terminated'); };
    const failed = await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI);
    expect([created.status, refused.status, failed.status]).toEqual([201, 403, 500]);

    const lines = connectLines();
    const byEvent = (e: string) => lines.find((l) => l.event === e);
    expect(byEvent('synapse_connect_source_created')?.correlation_id).toBe(created.headers['x-correlation-id']);
    expect(byEvent('synapse_connect_operator_refused')?.correlation_id).toBe(refused.headers['x-correlation-id']);
    expect(byEvent('synapse_connect_sources_list_failed')?.correlation_id).toBe(failed.headers['x-correlation-id']);
    lines.forEach((l) => expect(l.correlation_id).toMatch(UUID));
    expect(new Set(lines.map((l) => l.correlation_id)).size).toBe(3);
  });

  it("a caller's plain id is honored end to end; a forged one is replaced", async () => {
    const { app } = appWith();
    const ok = await request(app).post(`${CONNECT_ADMIN_BASE}/sources/walk`).set('Authorization', ALI).set('X-Correlation-ID', 'trace-0001-abcd').send({ area: 'Deep Ellum' });
    expect(ok.headers['x-correlation-id']).toBe('trace-0001-abcd');
    expect(connectLines().find((l) => l.event === 'synapse_connect_source_created')?.correlation_id).toBe('trace-0001-abcd');

    const forged = await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', RAM).set('X-Correlation-ID', 'x","level":"info');
    expect(forged.headers['x-correlation-id']).toMatch(UUID);
  });
});
