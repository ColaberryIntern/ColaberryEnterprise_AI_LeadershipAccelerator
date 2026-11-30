/**
 * EP3.1 client billing route, with the REAL billing service (only the walled reads are stubbed): 401 / 403 / 404-off;
 * every role reads; the response is asserted as EXACT JSON: a draft invoice is absent, a planned, a sent (overdue) and a
 * paid invoice are present with integer cents and their dates, totals add up, the contract is signed / unsigned.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockClientRead = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
  ClientContract: { name: 'ClientContract' },
  ClientInvoice: { name: 'ClientInvoice' },
}));
jest.mock('../../services/clientPortal/clientPortalReads', () => ({ clientRead: (...a: unknown[]) => mockClientRead(...a) }));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalBillingRoutes';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const URL = '/api/portal/client/billing';

const CONTRACTS = [row({ title: 'AI estimating pilot', term: 'pilot, 12 weeks', status: 'signed', signed_on: '2026-11-21', created_at: new Date() })];
// Postgres returns BIGINT as a string: the response must carry integer cents.
const INVOICES = [
  row({ number: 'INV-1', description: 'Signing', amount_cents: '1500000', status: 'paid', due_on: '2026-11-21', sent_on: '2026-11-21', paid_on: '2026-11-30' }),
  row({ number: 'INV-2', description: 'Test complete', amount_cents: '1500000', status: 'sent', due_on: '2026-01-01', sent_on: '2025-12-15', paid_on: null }),
  row({ number: 'INV-3', description: 'Go live + 30 days', amount_cents: '1000000', status: 'planned', due_on: '2027-01-15', sent_on: null, paid_on: null }),
  row({ number: 'INV-X', description: 'Draft that must never show', amount_cents: '999', status: 'draft', due_on: null, sent_on: null, paid_on: null }),
];

function open(role: 'owner' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockClientRead.mockImplementation(async (model: { name: string }) => (model.name === 'ClientContract' ? CONTRACTS : INVOICES));
});

describe('EP3.1 client billing route', () => {
  it('401 / 403 outside a company / 404 while off; no read', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).get(URL).set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    expect((await request(app).get(URL).set('Authorization', as('owner'))).status).toBe(404);
    expect(mockClientRead).not.toHaveBeenCalled();
  });

  it('the exact JSON: draft absent, integer cents, dates, overdue, totals, signed contract; walled reads for the session company', async () => {
    open('viewer');
    const res = await request(app).get(`${URL}?org_id=other`).set('Authorization', as('v'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mockClientRead.mock.calls.map((c) => [c[0].name, c[1]])).toEqual([['ClientContract', 'org-1'], ['ClientInvoice', 'org-1']]);
    expect(res.body).toEqual({
      contract: { title: 'AI estimating pilot', term: 'pilot, 12 weeks', status: 'signed', signedOn: '2026-11-21' },
      invoices: [
        { number: 'INV-1', description: 'Signing', amountCents: 1500000, status: 'paid', dueOn: '2026-11-21', sentOn: '2026-11-21', paidOn: '2026-11-30', overdue: false },
        { number: 'INV-2', description: 'Test complete', amountCents: 1500000, status: 'sent', dueOn: '2026-01-01', sentOn: '2025-12-15', paidOn: null, overdue: true },
        { number: 'INV-3', description: 'Go live + 30 days', amountCents: 1000000, status: 'planned', dueOn: '2027-01-15', sentOn: null, paidOn: null, overdue: false },
      ],
      totals: { invoicedCents: 3000000, paidCents: 1500000, outstandingCents: 1500000, overdueCount: 1 },
    });
    expect(JSON.stringify(res.body)).not.toContain('INV-X');
  });

  it('only a SENT invoice past its due day is overdue: a planned or paid one past due is not', async () => {
    open('owner');
    mockClientRead.mockImplementation(async (model: { name: string }) => (model.name === 'ClientContract' ? [] : [
      row({ number: 'P', description: 'Planned, past due', amount_cents: '100', status: 'planned', due_on: '2025-01-01', sent_on: null, paid_on: null }),
      row({ number: 'Q', description: 'Paid late', amount_cents: '100', status: 'paid', due_on: '2025-01-01', sent_on: '2024-12-01', paid_on: '2025-02-01' }),
    ]));
    const res = await request(app).get(URL).set('Authorization', as('o'));
    expect(res.body.invoices.map((i: { number: string; overdue: boolean }) => [i.number, i.overdue])).toEqual([['P', false], ['Q', false]]);
    expect(res.body.totals.overdueCount).toBe(0);
  });

  it('a sent (not signed) contract reads "unsigned"; a draft contract is no contract; nothing at all is empty', async () => {
    open('owner');
    mockClientRead.mockImplementation(async (model: { name: string }) => (model.name === 'ClientContract'
      ? [row({ title: 'Draft', term: null, status: 'draft', signed_on: null }), row({ title: 'Pilot', term: null, status: 'sent', signed_on: null })] : []));
    const res = await request(app).get(URL).set('Authorization', as('o'));
    expect(res.body.contract).toEqual({ title: 'Pilot', term: null, status: 'unsigned', signedOn: null });
    mockClientRead.mockResolvedValue([]);
    expect((await request(app).get(URL).set('Authorization', as('o'))).body).toEqual({ contract: null, invoices: [], totals: { invoicedCents: 0, paidCents: 0, outstandingCents: 0, overdueCount: 0 } });
  });
});
