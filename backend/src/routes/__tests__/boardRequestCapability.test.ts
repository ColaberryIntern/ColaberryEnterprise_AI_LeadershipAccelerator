/** AB4.1 (CC-20261205-sch1): filing a request against a capability (withCapability in boardBuilderRoutes). */
jest.mock('../../config/database', () => {
  const { Sequelize } = jest.requireActual('sequelize');
  return { sequelize: new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false }) };
});
const mockList = jest.fn();
jest.mock('../../services/agentDomain/capabilityProposalStore', () => ({ sqlProposalStore: { list: (...a: unknown[]) => mockList(...a) } }));
const mockLink = jest.fn(async () => undefined);
jest.mock('../../services/board/capabilityRequests', () => ({ linkRequest: (...a: unknown[]) => (mockLink as any)(...a) }));

import express from 'express';
import request from 'supertest';
import { withCapability } from '../board/boardBuilderRoutes';

const filed: unknown[] = [];
const app = express();
app.use(express.json());
// Stands in for handleFileChangeRequest: its schema is strict, so it refuses any body still carrying capability_key.
app.post('/r', withCapability, (req, res) => {
  if ('capability_key' in req.body) { res.status(400).json({ error: 'unknown key' }); return; }
  filed.push(req.body); res.status(201).json({ id: 'req-1', ...req.body });
});

beforeEach(() => { filed.length = 0; mockLink.mockClear(); mockList.mockResolvedValue([{ capabilityKey: 'marketing.funnel', status: 'approved' }, { capabilityKey: 'marketing.old', status: 'delivered' }, { capabilityKey: 'marketing.wip', status: 'with_ali' }]); });

it('a request with no capability files as before and links nothing', async () => {
  const r = await request(app).post('/r').send({ kind: 'change', domain_key: 'marketing', title: 't' });
  expect(r.status).toBe(201);
  expect(mockLink).not.toHaveBeenCalled();
});
it('a request on an approved (or delivered) capability files with the key taken off, and is linked after the 201', async () => {
  for (const k of ['marketing.funnel', 'marketing.old']) {
    const r = await request(app).post('/r').send({ kind: 'tool', domain_key: 'marketing', title: 't', capability_key: k });
    expect(r.status).toBe(201);
    expect(mockLink).toHaveBeenLastCalledWith('req-1', 'marketing', k);
  }
  expect(filed.every((b: any) => !('capability_key' in b))).toBe(true);
});
it('a capability not approved (or not on this domain) is refused and nothing is filed', async () => {
  for (const k of ['marketing.wip', 'sales.funnel', 'x']) {
    const r = await request(app).post('/r').send({ kind: 'tool', domain_key: 'marketing', title: 't', capability_key: k });
    expect(r.status).toBe(400);
  }
  expect(filed).toHaveLength(0);
  expect(mockLink).not.toHaveBeenCalled();
});
it('a refused filing (not 201) links nothing', async () => {
  const app2 = express(); app2.use(express.json());
  app2.post('/r', withCapability, (_req, res) => { res.status(400).json({ error: 'title too short' }); });
  const r = await request(app2).post('/r').send({ kind: 'tool', domain_key: 'marketing', title: '', capability_key: 'marketing.funnel' });
  expect(r.status).toBe(400);
  expect(mockLink).not.toHaveBeenCalled();
});
