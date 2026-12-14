/**
 * BE1.5: binding the program to the brand's LinkedIn member account, and the status the tab shows.
 * Real JWTs through the real requireAdmin; the store and the account list are fakes.
 */
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.mock('../../../config/env', () => ({ env: { jwtSecret: ['test', 'secret', 'be15'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none', frontendUrl: 'https://x.test' } }));
jest.mock('../../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import { brandContentProgramRoutes, type PermissionCheck } from '../brandContentProgramRoutes';
import type { ProgramStore, ProgramView } from '../../../services/brandContent/programStore';
import type { AccountFacts } from '../../../services/brandContent/linkedInHealth';
import { diffProgram } from '../../../services/brandContent/programEdit';

const SECRET = ['test', 'secret', 'be15'].join('-');
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const ACC = 'a0000000-0000-4000-8000-000000000001';
const ACC2 = 'a0000000-0000-4000-8000-000000000002';
const ORG = 'a0000000-0000-4000-8000-000000000003';
const NOW = new Date('2026-12-11T14:05:00Z');
const PROGRAM = '/api/admin/marketing/brand-content/program';
const STATUS = '/api/admin/marketing/brand-content/linkedin';
const ali = () => `Bearer ${jwt.sign({ sub: 'admin-ali', email: 'ali@colaberry.com', role: 'admin' }, SECRET)}`;
const someone = () => `Bearer ${jwt.sign({ sub: 'admin-x', email: 'x@colaberry.com', role: 'admin' }, SECRET)}`;
const aliOnly: PermissionCheck = async (admin) => admin.email === 'ali@colaberry.com';

const acct = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  id: ACC, brand_id: BRAND, provider: 'linkedin_member', status: 'connected', revoked_at: null,
  display_name: 'Ali Muwwakkil', connected_by: 'admin-ali', access_token_expires_at: '2026-12-18T18:00:00Z', ...over,
});

function setup(accounts: AccountFacts[], bound: string | null = null) {
  const program: ProgramView = {
    id: 'p1', tenant_id: 't1', brand_id: BRAND, updated_at: NOW.toISOString(),
    fields: { channel_account_id: bound, autonomy_level: 2 },
  };
  const writes: unknown[] = [];
  const store: ProgramStore = {
    getByBrand: async (b) => (b === BRAND ? { ...program, fields: { ...program.fields } } : null),
    applyEdit: async (_id, edit) => {
      const changed = Object.keys(diffProgram(program.fields, edit));
      if (changed.length) { Object.assign(program.fields, edit); writes.push(edit); }
      return { program: { ...program, fields: { ...program.fields } }, changed };
    },
    history: async () => [],
  };
  const app = express();
  app.use(express.json());
  app.use(brandContentProgramRoutes(store, aliOnly, async () => accounts, () => NOW));
  return { app, writes, program };
}

describe('BE1.5 status: the account resolves for the brand', () => {
  it('the single live member account resolves, with the 7-day verdict and the line the tab shows', async () => {
    const { app } = setup([acct(), acct({ id: ORG, provider: 'linkedin_organization' })]);
    const r = await request(app).get(`${STATUS}?brandId=${BRAND}`).set('Authorization', ali());
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      account: { id: ACC, display_name: 'Ali Muwwakkil', status: 'connected', connected_by: 'admin-ali', access_token_expires_at: '2026-12-18T18:00:00Z' },
      bound: false,
      choices: [{ id: ACC, display_name: 'Ali Muwwakkil' }],
      verdict: { kind: 'expiring', daysLeft: 7 },
      line: 'LinkedIn (Ali Muwwakkil) access ends in 7 days. Reconnect it before then.',
    });
  });

  it('two live accounts and no binding: no account, both offered as choices; bound one wins once chosen', async () => {
    const two = [acct(), acct({ id: ACC2, display_name: 'Second' })];
    const unbound = await request(setup(two).app).get(`${STATUS}?brandId=${BRAND}`).set('Authorization', ali());
    expect(unbound.body).toMatchObject({ account: null, verdict: { kind: 'no_account' }, choices: [{ id: ACC }, { id: ACC2 }] });
    const bound = await request(setup(two, ACC2).app).get(`${STATUS}?brandId=${BRAND}`).set('Authorization', ali());
    expect(bound.body).toMatchObject({ account: { id: ACC2 }, bound: true });
  });

  it('401 without a session, 403 for an admin not permitted on the brand, 400 for a bad brandId', async () => {
    const { app } = setup([acct()]);
    expect((await request(app).get(`${STATUS}?brandId=${BRAND}`)).status).toBe(401);
    expect((await request(app).get(`${STATUS}?brandId=${BRAND}`).set('Authorization', someone())).status).toBe(403);
    expect((await request(app).get(`${STATUS}?brandId=nope`).set('Authorization', ali())).status).toBe(400);
  });
});

describe('BE1.5 binding the program to the account', () => {
  it('binds a live member account on the brand, and binding it again changes nothing', async () => {
    const { app, writes } = setup([acct(), acct({ id: ACC2 })]);
    const first = await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: ACC2 });
    expect(first.status).toBe(200);
    expect(first.body.changed).toEqual(['channel_account_id']);
    const again = await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: ACC2 });
    expect(again.body.changed).toEqual([]);
    expect(writes).toHaveLength(1);
  });

  it.each([
    ['a company page', ORG],
    ['an id not on this brand', 'a0000000-0000-4000-8000-0000000000ff'],
  ])('refuses %s with 400 and writes nothing', async (_label, id) => {
    const { app, writes } = setup([acct(), acct({ id: ORG, provider: 'linkedin_organization' })]);
    const r = await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: id });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('That account is not a live LinkedIn member account on this brand');
    expect(writes).toHaveLength(0);
  });

  it('refuses a revoked account, a non-UUID, and accepts null to unbind', async () => {
    const { app } = setup([acct({ status: 'revoked' })], ACC);
    expect((await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: ACC })).status).toBe(400);
    expect((await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: 'x' })).status).toBe(400);
    const un = await request(app).put(`${PROGRAM}?brandId=${BRAND}`).set('Authorization', ali()).send({ channel_account_id: null });
    expect(un.status).toBe(200);
    expect(un.body.changed).toEqual(['channel_account_id']);
  });
});
