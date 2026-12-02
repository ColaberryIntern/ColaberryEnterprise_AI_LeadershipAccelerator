/**
 * RND-7: the Mandrill inbound webhook must accept a real-sized reply. Before the fix the route used
 * body-parser's 100 KB default, so a reply with a signature logo or a quoted HTML email threw
 * PayloadTooLargeError and the route answered 500 (reproduced live 2026-12-02 with a ~300 KB reply).
 * Exercises the real parser over real HTTP (supertest), not a mock.
 */
import express from 'express';
import request from 'supertest';
import { mandrillInboundBody, MANDRILL_INBOUND_BODY_LIMIT } from '../mandrillInboundBody';

function app() {
  const a = express();
  a.post('/inbound', mandrillInboundBody, (req, res) => {
    const events = JSON.parse(req.body.mandrill_events);
    res.status(200).json({ events: events.length, size: String(events[0].msg.raw_msg).length });
  });
  // Mirror the app's catch-all shape so an over-limit body is observable as its status.
  a.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status || 500).json({ type: err.type || 'unknown' });
  });
  return a;
}

/** A Mandrill-shaped inbound POST body whose raw message is `bytes` long. */
function mandrillBody(bytes: number) {
  const raw = 'A'.repeat(bytes);
  return 'mandrill_events=' + encodeURIComponent(JSON.stringify([{ event: 'inbound', msg: { email: 'maya@reply.colaberry.ai', from_email: 'x@example.com', subject: 'Re: Open House', text: 'Yes, I will be there.', raw_msg: raw } }]));
}

describe('mandrillInboundBody', () => {
  it('matches the nginx edge cap for /api/ (1 MB)', () => {
    expect(MANDRILL_INBOUND_BODY_LIMIT).toBe('1mb');
  });

  it('accepts a 300 KB reply, the size that was dropped in production', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(300 * 1024));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ events: 1, size: 300 * 1024 });
  });

  it('still accepts a small plain-text reply', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(200));
    expect(r.status).toBe(200);
  });

  it('rejects a body over 1 MB with 413 (named), not an opaque 500', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(1100 * 1024));
    expect(r.status).toBe(413);
    expect(r.body.type).toBe('entity.too.large');
  });

  it('the old default (100 KB) would have rejected the 300 KB reply: guards against a revert', async () => {
    const old = express();
    old.post('/inbound', express.urlencoded({ extended: false }), (_q, s) => { s.sendStatus(200); });
    old.use((err: any, _q: express.Request, s: express.Response, _n: express.NextFunction) => { s.status(err.status || 500).end(); });
    const r = await request(old).post('/inbound').type('form').send(mandrillBody(300 * 1024));
    expect(r.status).toBe(413);
  });
});
