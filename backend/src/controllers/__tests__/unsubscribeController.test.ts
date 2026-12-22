/**
 * Integration tests for the public one-click unsubscribe endpoint.
 * Mocks the models module + processOptOut; uses a real signed token so the
 * controller's verification runs for real. Covers happy path, idempotency,
 * invalid token, unknown lead, malformed query, one-click POST, and DB failure.
 */
import express from 'express';
import request from 'supertest';
import { signUnsubscribe } from '../../services/unsubscribeTokenService';

const findByPk = jest.fn();
const processOptOut = jest.fn().mockResolvedValue({ cancelled: 0 });

jest.mock('../../models', () => ({ Lead: { findByPk: (...a: any[]) => findByPk(...a) } }));
jest.mock('../../services/unsubscribeEnforcementService', () => ({
  processOptOut: (...a: any[]) => processOptOut(...a),
}));
const findUnsubscribeAttribution = jest.fn().mockResolvedValue(null);
const recordUnsubscribeOutcome = jest.fn().mockResolvedValue(true);
jest.mock('../../services/unsubscribe/unsubscribeAttribution', () => ({
  findUnsubscribeAttribution: (...a: any[]) => findUnsubscribeAttribution(...a),
  recordUnsubscribeOutcome: (...a: any[]) => recordUnsubscribeOutcome(...a),
}));

const LEAD_ID = 5271;
const EMAIL = 'haithamnori@gmail.com';
const validSig = signUnsubscribe(LEAD_ID, EMAIL);

const buildApp = async () => {
  const app = express();
  const routerModule = await import('../../routes/unsubscribeRoutes');
  app.use(routerModule.default);
  return app;
};

beforeEach(() => {
  findByPk.mockReset();
  processOptOut.mockReset();
  processOptOut.mockResolvedValue({ cancelled: 0 });
  findUnsubscribeAttribution.mockReset();
  findUnsubscribeAttribution.mockResolvedValue(null);
  recordUnsubscribeOutcome.mockReset();
  recordUnsubscribeOutcome.mockResolvedValue(true);
});

describe('GET /api/unsubscribe', () => {
  it('shows the Unsubscribe button and does NOT opt out (a mail scanner opening the link is harmless)', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('<form method="post"');
    expect(res.text).toContain(`action="/api/unsubscribe?lid=${LEAD_ID}&amp;sig=${validSig}"`);
    expect(res.text).toContain('name="confirm" value="1"');
    expect(res.headers['content-security-policy']).toContain("form-action 'self'");
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('opening the link twice still writes nothing', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('is idempotent: already-unsubscribed lead succeeds without a new opt-out', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'unsubscribed' });
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    expect(res.status).toBe(200);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('rejects an invalid signature (no opt-out)', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${'0'.repeat(64)}`);
    expect(res.status).toBe(400);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('rejects a malformed query (missing sig)', async () => {
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}`);
    expect(res.status).toBe(400);
    expect(findByPk).not.toHaveBeenCalled();
  });

  it('treats an unknown lead as an invalid link (no opt-out)', async () => {
    findByPk.mockResolvedValue(null);
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=999999&sig=${validSig}`);
    expect(res.status).toBe(400);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('returns 503 when the lookup fails (no false success)', async () => {
    findByPk.mockRejectedValue(new Error('db down'));
    const app = await buildApp();
    const res = await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    expect(res.status).toBe(503);
    expect(processOptOut).not.toHaveBeenCalled();
  });
});

describe('POST /api/unsubscribe (RFC 8058 one-click)', () => {
  it('opts out on a valid one-click POST', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app)
      .post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`)
      .type('form')
      .send('List-Unsubscribe=One-Click');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'unsubscribed' });
    expect(processOptOut).toHaveBeenCalledTimes(1);
  });

  it('the page button (confirm=1) opts out and shows the human page', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app)
      .post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`)
      .type('form')
      .send('confirm=1');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/been unsubscribed/);
    expect(processOptOut).toHaveBeenCalledTimes(1);
    expect(processOptOut).toHaveBeenCalledWith(LEAD_ID, 'email', expect.any(String), 'unsub_link', null);
    expect(recordUnsubscribeOutcome).not.toHaveBeenCalled();
  });

  it('attributes the opt-out to the campaign email the lead last received', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const attribution = { campaignId: 'camp-1', scheduledEmailId: 'se-1', stepIndex: 2 };
    findUnsubscribeAttribution.mockResolvedValue(attribution);
    const app = await buildApp();
    const res = await request(app).post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`).type('form').send('confirm=1');
    expect(res.status).toBe(200);
    expect(processOptOut).toHaveBeenCalledWith(LEAD_ID, 'email', expect.any(String), 'unsub_link', 'camp-1');
    expect(recordUnsubscribeOutcome).toHaveBeenCalledWith(LEAD_ID, attribution, 'unsub_link');
  });

  it('a GET (mail scanner) never looks up or records attribution', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    await request(app).get(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`);
    expect(findUnsubscribeAttribution).not.toHaveBeenCalled();
    expect(recordUnsubscribeOutcome).not.toHaveBeenCalled();
  });

  it('pressing the button again is idempotent (no second opt-out)', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'unsubscribed' });
    const app = await buildApp();
    const res = await request(app).post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`).type('form').send('confirm=1');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/been unsubscribed/);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('the button with a bad token shows the invalid page and writes nothing', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app).post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${'0'.repeat(64)}`).type('form').send('confirm=1');
    expect(res.status).toBe(400);
    expect(res.text).toMatch(/invalid or expired/);
    expect(processOptOut).not.toHaveBeenCalled();
  });

  it('the button when the database is down shows a retry page, never a false success', async () => {
    findByPk.mockRejectedValue(new Error('db down'));
    const app = await buildApp();
    const res = await request(app).post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${validSig}`).type('form').send('confirm=1');
    expect(res.status).toBe(503);
    expect(res.text).toMatch(/try again/);
  });

  it('rejects a one-click POST with a bad token', async () => {
    findByPk.mockResolvedValue({ id: LEAD_ID, email: EMAIL, status: 'new' });
    const app = await buildApp();
    const res = await request(app)
      .post(`/api/unsubscribe?lid=${LEAD_ID}&sig=${'0'.repeat(64)}`)
      .type('form')
      .send('List-Unsubscribe=One-Click');
    expect(res.status).toBe(400);
    expect(processOptOut).not.toHaveBeenCalled();
  });
});
