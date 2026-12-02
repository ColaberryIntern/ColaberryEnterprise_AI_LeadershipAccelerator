/**
 * RND-7 / RND-8: the Mandrill inbound webhook must accept a real-sized reply. Before RND-7 the route
 * used body-parser's 100 KB default, so a reply with a signature logo or a quoted HTML email threw
 * PayloadTooLargeError and the route answered 500 (reproduced live 2026-12-02 with a ~300 KB reply).
 * RND-8 raised both nginx and this parser to 80 MB so replies with real attachments get through.
 * Exercises the real parser over real HTTP (supertest), not a mock, and pins nginx to the parser.
 */
import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { mandrillInboundBody, MANDRILL_INBOUND_BODY_LIMIT } from '../mandrillInboundBody';

const NGINX = path.join(__dirname, '..', '..', '..', '..', 'nginx', 'nginx.conf');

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
  it('nginx raises exactly this path to the same limit as the parser (one limit, not two)', () => {
    const conf = fs.readFileSync(NGINX, 'utf8');
    const block = conf.match(/location\s*=\s*\/api\/webhook\/mandrill\/inbound\s*\{([^}]*)\}/);
    expect(block).not.toBeNull();
    const nginxLimit = (block![1].match(/client_max_body_size\s+(\d+)m\s*;/) || [])[1];
    expect(nginxLimit).toBeDefined();
    expect(`${nginxLimit}mb`).toBe(MANDRILL_INBOUND_BODY_LIMIT);
    expect(block![1]).toMatch(/proxy_pass\s+http:\/\/accelerator-backend:3001\s*;/);
  });

  it('covers a max-size Mandrill message (25 MB, attachments twice in base64): at least 70 MB', () => {
    expect(parseInt(MANDRILL_INBOUND_BODY_LIMIT, 10)).toBeGreaterThanOrEqual(70);
  });

  it('accepts a 300 KB reply, the size that was dropped in production', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(300 * 1024));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ events: 1, size: 300 * 1024 });
  });

  it('accepts a 5 MB reply (a real attachment), which nginx and the old parser both refused', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(5 * 1024 * 1024));
    expect(r.status).toBe(200);
    expect(r.body.size).toBe(5 * 1024 * 1024);
  });

  it('still accepts a small plain-text reply', async () => {
    const r = await request(app()).post('/inbound').type('form').send(mandrillBody(200));
    expect(r.status).toBe(200);
  });

  it('the old default (100 KB) would have rejected the 300 KB reply: guards against a revert', async () => {
    const old = express();
    old.post('/inbound', express.urlencoded({ extended: false }), (_q, s) => { s.sendStatus(200); });
    old.use((err: any, _q: express.Request, s: express.Response, _n: express.NextFunction) => { s.status(err.status || 500).end(); });
    const r = await request(old).post('/inbound').type('form').send(mandrillBody(300 * 1024));
    expect(r.status).toBe(413);
  });
});
