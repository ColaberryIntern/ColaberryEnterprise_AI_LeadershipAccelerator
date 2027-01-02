import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { recordCustomer } from '../../services/solutionPacks/partners/partnerLedger';
import { ensurePartnerSource } from '../../services/solutionPacks/partners/partnerSources';
import { NOBODY, PARTNER_A, PARTNER_B, partnerWorld } from '../../services/solutionPacks/partners/__tests__/memoryPartnerWorld';
import { createReferralPartnerRouter, REFERRAL_PACKS_PATH } from '../referralPartnerRoutes';

/** SP2.2 partner self view: only the signed-in partner's own codes, no emails, alumni auth enforced. */
const alumni = (sub: string) => `Bearer ${jwt.sign({ sub, email: 'pat@example.com', role: 'alumni' }, env.jwtSecret)}`;
const ADMIN = `Bearer ${jwt.sign({ sub: PARTNER_A, email: 'ali@colaberry.com', role: 'super_admin' }, env.jwtSecret)}`;

async function appWith() {
  const w = partnerWorld();
  const mine = await ensurePartnerSource(PARTNER_A, 'insurance', w.deps);
  await ensurePartnerSource(PARTNER_B, 'dental', w.deps);
  w.funnel.counts[mine.source.id] = { visits: 5, demos_tried: 2, leads: 1 };
  await recordCustomer({ source_id: mine.source.id, customer_name: 'Sample Agency', contact_email: 'owner@example.com', monthly_fee_cents: 30_000, months_billed: 1 }, w.deps);
  const app = express();
  app.use(createReferralPartnerRouter(w.deps));
  return { app, ...w };
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('GET /api/referrals/solution-packs', () => {
  it('401 without a token or with a bad one; 403 for a non-alumni token', async () => {
    const { app } = await appWith();
    expect((await request(app).get(REFERRAL_PACKS_PATH)).status).toBe(401);
    expect((await request(app).get(REFERRAL_PACKS_PATH).set('Authorization', 'Bearer garbage')).status).toBe(401);
    expect((await request(app).get(REFERRAL_PACKS_PATH).set('Authorization', ADMIN)).status).toBe(403);
  });

  it('answers only the partner\'s own links, funnel and commission owed, with no emails', async () => {
    const { app } = await appWith();
    const res = await request(app).get(REFERRAL_PACKS_PATH).set('Authorization', alumni(PARTNER_A));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.links.map((l: { pack_slug: string }) => l.pack_slug)).toEqual(['insurance']);
    expect(res.body.links[0]).toMatchObject({ visits: 5, demos_tried: 2, leads: 1, customers: 1, commission_owed_cents: 3_000 });
    expect(res.body.totals.owed_cents).toBe(3_000);
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('a profile that is gone is 404', async () => {
    const { app } = await appWith();
    expect((await request(app).get(REFERRAL_PACKS_PATH).set('Authorization', alumni(NOBODY))).status).toBe(404);
  });
});
