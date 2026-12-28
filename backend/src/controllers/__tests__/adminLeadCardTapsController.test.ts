import express from 'express';
import request from 'supertest';
import { cardTapHandlers } from '../adminLeadCardTapsController';
import { memoryTapStore } from '../../services/synapseConnect/__tests__/memoryTapStore';

/**
 * SC8.2: GET /api/admin/leads/:id/card-taps (the handler; the route's guard is requireSalesOrAdmin in leadRoutes.ts,
 * pinned below). Flag off answers 404, a bad id 400, and a lead's visits come back grouped with confirmed false.
 */
async function appWith(on = true) {
  const store = memoryTapStore({ 'v-1': 42 });
  await store.insert('v-1', [{ seq: 1, name: 'tile_open', target: 'speaking' }, { seq: 2, name: 'blueprint_saved' }], 'c');
  const app = express();
  app.get('/api/admin/leads/:id/card-taps', cardTapHandlers(store, () => on).one);
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).json({ error: err.name }); });
  return app;
}

describe('GET /api/admin/leads/:id/card-taps', () => {
  it('the lead\'s card visits, taps in order with labels, not yet confirmed', async () => {
    const res = await request(await appWith()).get('/api/admin/leads/42/card-taps');
    expect(res.status).toBe(200);
    expect(res.body.visits).toHaveLength(1);
    expect(res.body.visits[0]).toMatchObject({ session_id: 'v-1', confirmed: false });
    expect(res.body.visits[0].taps.map((t: { name: string; label: string }) => [t.name, t.label])).toEqual([
      ['tile_open', 'Opened a "How can I help" tile'], ['blueprint_saved', 'Saved the blueprint'],
    ]);
  });

  it('a lead with no card visits: an empty list', async () => {
    const res = await request(await appWith()).get('/api/admin/leads/7/card-taps');
    expect(res.body).toEqual({ visits: [] });
  });

  it('a bad id: 400; flag off: 404', async () => {
    expect((await request(await appWith()).get('/api/admin/leads/abc/card-taps')).status).toBe(400);
    expect((await request(await appWith(false)).get('/api/admin/leads/42/card-taps')).status).toBe(404);
  });

  it('the route is mounted behind requireSalesOrAdmin, above the /:id route', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const src: string = require('fs').readFileSync(require('path').join(__dirname, '../../routes/admin/leadRoutes.ts'), 'utf8');
    const line = src.indexOf("router.get('/api/admin/leads/:id/card-taps', requireSalesOrAdmin, handleAdminGetLeadCardTaps);");
    expect(line).toBeGreaterThan(-1);
    expect(line).toBeLessThan(src.indexOf("router.get('/api/admin/leads/:id', requireSalesOrAdmin, handleAdminGetLead);"));
  });
});
