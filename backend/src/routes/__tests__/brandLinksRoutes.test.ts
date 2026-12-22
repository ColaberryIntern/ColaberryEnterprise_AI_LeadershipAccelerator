/** BE7.1: POST /links/profile. The same approver rule as the queue; the link itself is made by trackedLinks.ts. */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { TrackedLinkError } from '../../services/brandContent/trackedLinks';
import type { ProgramView } from '../../services/brandContent/programStore';
import { makeLinksRouter } from '../brandContentLinksRouter';

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const BASE = '/links';
const PROGRAM = { id: 'p1', tenant_id: 't1', brand_id: BRAND, updated_at: '', fields: {} } as ProgramView;
const LINK = { id: 'l1', url: 'https://enterprise.colaberry.ai/r/PRFL2345', destination: 'https://enterprise.colaberry.ai/split-the-work', clicks: 3, reused: true };

const mint = jest.fn();
const leads = jest.fn();
function app() {
  const a = express();
  const guard = (req: Request, res: Response, next: NextFunction) => { if (!req.header('x-who')) { res.status(401).end(); return; } next(); };
  const access = { actorFor: async (req: Request) => (req.header('x-who') === 'ali' ? { adminId: 'a', email: 'a@example.com' } : null) };
  a.use(makeLinksRouter(BASE, guard, access, { programFor: async (b) => (b === BRAND ? PROGRAM : null), mint, leads }));
  return a;
}
const post = (who: string | null, brandId = BRAND) => {
  const r = request(app()).post(`${BASE}/profile?brandId=${brandId}`);
  return who ? r.set('x-who', who) : r;
};

beforeEach(() => { mint.mockReset().mockResolvedValue(LINK); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('the brand\'s leads (BE7.2)', () => {
  const get = (who: string | null, q = `brandId=${BRAND}`) => { const r = request(app()).get(`/leads?${q}`); return who ? r.set('x-who', who) : r; };
  const LEAD = { lead_id: 7, name: 'N', email: 'n@example.com', created_at: 'x', tracked: { source: 'direct_or_unknown', label: 'direct or unknown', first: null, last: null }, self_reported: null };
  beforeEach(() => leads.mockReset().mockResolvedValue([LEAD]));

  it('gives the approver each lead with its tracked source', async () => {
    const r = await get('ali');
    expect([r.status, r.body]).toEqual([200, { leads: [LEAD] }]);
    expect(leads).toHaveBeenCalledWith(BRAND, 100);
  });

  it('shows nobody else a name or an email', async () => {
    expect((await get(null)).status).toBe(401);
    expect((await get('someone')).status).toBe(403);
    expect((await get('ali', 'brandId=nope')).status).toBe(400);
    expect((await get('ali', `brandId=${BRAND}&limit=501`)).status).toBe(400);
    expect(leads).not.toHaveBeenCalled();
  });

  it('a failure is a 500 that leaks nothing', async () => {
    leads.mockRejectedValueOnce(new Error('password=hunter2'));
    const r = await get('ali');
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('hunter2');
  });
});

describe('the profile link (BE7.1)', () => {
  it('gives the approver the link, where it goes and its clicks', async () => {
    const r = await post('ali');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ url: LINK.url, destination: LINK.destination, clicks: 3 });
    expect(mint).toHaveBeenCalledWith({ tenantId: 't1', brandId: BRAND });
  });

  it('refuses no sign-in, anyone but the approver, a bad brand id and a brand with no program, and makes nothing', async () => {
    expect((await post(null)).status).toBe(401);
    expect((await post('someone')).status).toBe(403);
    expect((await post('ali', 'nope')).status).toBe(400);
    expect((await post('ali', '280162e1-3e36-434a-a23c-342545777e1c')).status).toBe(404);
    expect(mint).not.toHaveBeenCalled();
  });

  it('a link that cannot be made is a 409 with the reason; anything else is a 500 that leaks nothing', async () => {
    mint.mockRejectedValueOnce(new TrackedLinkError('not a configured brand domain'));
    expect(await post('ali')).toMatchObject({ status: 409, body: { error: 'not a configured brand domain', error_class: 'TrackedLinkError' } });
    mint.mockRejectedValueOnce(new Error('password=hunter2'));
    const r = await post('ali');
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('hunter2');
  });
});
