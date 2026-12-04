import fs from 'fs';
import path from 'path';
import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

/**
 * The three read-only surfaces beside the approval queue: the history, what is prepared but not
 * yet queued, and the automation controls.
 *
 * Three things this route file owns and the services cannot defend on their own:
 *
 *   1. THAT THEY ARE READ-ONLY. No POST, PUT, PATCH or DELETE exists here, read structurally from
 *      the source, because an automation-controls route that accepted a confidence threshold
 *      would be the first half of a mechanism whose second half sends mail without a person.
 *   2. THAT THE PATHS CANNOT BE SWALLOWED. `/outbound/:id` next door matches any single segment,
 *      so a sibling at `/outbound/history` would answer "must be a uuid" depending on mount
 *      order. These paths are deliberately not children of `/outbound/`.
 *   3. THAT NO RESPONSE CARRIES A RAW ADDRESS.
 */

const mockHistory = jest.fn();
const mockTotals = jest.fn();
const mockControls = jest.fn();
const mockUpcoming = jest.fn();

jest.mock('../../../services/maya/outboundHistory', () => ({
  listOutboundHistory: (...a: unknown[]) => mockHistory(...a),
  outboundHistoryTotals: (...a: unknown[]) => mockTotals(...a),
}));
jest.mock('../../../services/maya/outboundAutomationControls', () => ({
  automationControls: (...a: unknown[]) => mockControls(...a),
}));
jest.mock('../../../services/maya/outboundUpcoming', () => ({
  listOutboundUpcoming: (...a: unknown[]) => mockUpcoming(...a),
}));

import routes from '../mayaOutboundHistoryRoutes';
import { env } from '../../../config/env';

const token = (email: string, role: string) =>
  `Bearer ${jwt.sign({ sub: 'u1', email, role }, env.jwtSecret, { expiresIn: '5m' })}`;
const ALI = token('ali@colaberry.com', 'admin');
const OTHER_ADMIN = token('ops@colaberry.com', 'admin');

function app(): Express {
  const a = express();
  a.use(express.json());
  a.use(routes);
  return a;
}

const HISTORY_ROW = {
  id: '11111111-2222-4333-8444-555555555555',
  recipient_ref: 'lead:1',
  recipient_masked: 'l***@example.com',
  recipient_display: 'A Learner',
  channel: 'email',
  subject: 'Your next lesson',
  composed_by: 'explorer_growth:d1',
  capability: 'sendEmail',
  correlation_id: 'c1',
  status: 'sent',
  decided_by: 'ali@colaberry.com',
  decided_at: '2026-12-04T17:40:00.000Z',
  decided_by_kind: 'human',
  decision_note: null,
  delivered_at: '2026-12-04T17:40:43.000Z',
  failure_reason: null,
  created_at: '2026-12-04T09:00:00.000Z',
  gap_minutes_since_previous_send: 4.4,
};

beforeEach(() => {
  mockHistory.mockReset().mockResolvedValue([HISTORY_ROW]);
  mockTotals.mockReset().mockResolvedValue({
    sent: 4, rejected: 1, failed: 0, expired: 0, pending: 1,
    decided_by_human: 5, decided_by_automation: 0,
  });
  mockControls.mockReset().mockResolvedValue([
    { key: 'human_approval', label: 'A person approves every message', what_it_does: 'x', state: 'enforced', value: 'on', settable: false, blocked_until: 'invariant' },
  ]);
  mockUpcoming.mockReset().mockResolvedValue({
    ready_to_queue: [{
      id: '99999999-2222-4333-8444-555555555555',
      stage: 'ready_to_queue',
      subject: 'Next step on your build',
      recipient_masked: 'l***@example.com',
      drafted_at: '2026-10-31T16:08:00.000Z',
      age_days: 34,
      decision_date: '2026-09-02',
      decision_id: 'd-old',
      refusal_reasons: [],
      brain_snapshot_present: false,
    }],
    copy_refused: [],
    not_drafted: { count: 1349, window_days: 7, by_date: [{ decision_date: '2026-12-04', decided: 1356, drafted: 7 }] },
    promotion: { automatic: false, explanation: 'Nothing below moves into your approval queue on its own.' },
    totals: { ready_to_queue: 1, copy_refused: 0, oldest_age_days: 34 },
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('GET /api/admin/maya/outbound-history', () => {
  it('401 without a token', async () => {
    expect((await request(app()).get('/api/admin/maya/outbound-history')).status).toBe(401);
  });

  it('200 for any admin, because an automation nobody can audit is one nobody should trust', async () => {
    const res = await request(app()).get('/api/admin/maya/outbound-history').set('Authorization', OTHER_ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    expect(res.body.history[0]).toMatchObject({ status: 'sent', decided_by_kind: 'human' });
    expect(res.body.totals).toMatchObject({ sent: 4, decided_by_automation: 0 });
  });

  it('carries no raw address and no body', async () => {
    const res = await request(app()).get('/api/admin/maya/outbound-history').set('Authorization', ALI);
    expect(JSON.stringify(res.body)).not.toContain('learner@example.com');
    expect(res.body.history[0].body).toBeUndefined();
    expect(res.body.history[0].recipient_masked).toBe('l***@example.com');
  });

  it('passes a valid limit and status through', async () => {
    await request(app())
      .get('/api/admin/maya/outbound-history?limit=10&status=rejected').set('Authorization', ALI);
    expect(mockHistory).toHaveBeenCalledWith({ limit: 10, status: 'rejected' });
  });

  it('400 on a bad limit, without touching the service', async () => {
    const res = await request(app())
      .get('/api/admin/maya/outbound-history?limit=everything').set('Authorization', ALI);
    expect(res.status).toBe(400);
    expect(res.body.error_class).toBe('ValidationError');
    expect(mockHistory).not.toHaveBeenCalled();
  });

  it('400 on a status that is not a real status', async () => {
    const res = await request(app())
      .get('/api/admin/maya/outbound-history?status=whatever').set('Authorization', ALI);
    expect(res.status).toBe(400);
    expect(mockHistory).not.toHaveBeenCalled();
  });

  it('500 classified, not an unhandled throw, when the read fails', async () => {
    mockHistory.mockRejectedValue(new Error('boom'));
    const res = await request(app()).get('/api/admin/maya/outbound-history').set('Authorization', ALI);
    expect(res.status).toBe(500);
    expect(res.body.error_class).toBeTruthy();
  });
});

describe('GET /api/admin/maya/outbound-upcoming', () => {
  it('401 without a token', async () => {
    expect((await request(app()).get('/api/admin/maya/outbound-upcoming')).status).toBe(401);
  });

  it('returns the stages, the age, and the sentence saying nothing promotes itself', async () => {
    const res = await request(app()).get('/api/admin/maya/outbound-upcoming').set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ ready_to_queue: 1, oldest_age_days: 34 });
    expect(res.body.ready_to_queue[0]).toMatchObject({ age_days: 34, decision_date: '2026-09-02' });
    // The honest headline, not a footnote: a screen that omitted this would imply a schedule.
    expect(res.body.promotion.automatic).toBe(false);
    expect(res.body.promotion.explanation).toBeTruthy();
  });

  it('carries no raw address and no body', async () => {
    const res = await request(app()).get('/api/admin/maya/outbound-upcoming').set('Authorization', ALI);
    expect(JSON.stringify(res.body)).not.toContain('learner@example.com');
    expect(res.body.ready_to_queue[0].body).toBeUndefined();
    expect(res.body.ready_to_queue[0].recipient_masked).toBe('l***@example.com');
  });

  it('passes limit and window_days through under their service names', async () => {
    await request(app())
      .get('/api/admin/maya/outbound-upcoming?limit=10&window_days=14').set('Authorization', ALI);
    expect(mockUpcoming).toHaveBeenCalledWith({ limit: 10, windowDays: 14 });
  });

  it('400 on a window_days past the ceiling, without touching the service', async () => {
    const res = await request(app())
      .get('/api/admin/maya/outbound-upcoming?window_days=400').set('Authorization', ALI);
    expect(res.status).toBe(400);
    expect(res.body.error_class).toBe('ValidationError');
    expect(mockUpcoming).not.toHaveBeenCalled();
  });

  it('500 classified when the read fails', async () => {
    mockUpcoming.mockRejectedValue(new Error('boom'));
    const res = await request(app()).get('/api/admin/maya/outbound-upcoming').set('Authorization', ALI);
    expect(res.status).toBe(500);
    expect(res.body.error_class).toBeTruthy();
  });
});

describe('GET /api/admin/maya/outbound-automation', () => {
  it('401 without a token', async () => {
    expect((await request(app()).get('/api/admin/maya/outbound-automation')).status).toBe(401);
  });

  it('returns the rules and the controls', async () => {
    const res = await request(app()).get('/api/admin/maya/outbound-automation').set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.body.rules).toMatchObject({ min_gap_minutes: 5, per_person_cooldown_days: 3 });
    expect(res.body.controls[0]).toMatchObject({ key: 'human_approval', settable: false });
  });

  it('500 classified when the controls cannot be read', async () => {
    mockControls.mockRejectedValue(new Error('boom'));
    expect((await request(app()).get('/api/admin/maya/outbound-automation').set('Authorization', ALI)).status)
      .toBe(500);
  });
});

describe('read-only and collision-proof, read from the source', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'mayaOutboundHistoryRoutes.ts'), 'utf8');
  /** Comments stripped: the file DISCUSSES writes and ordering at length, and should keep doing so. */
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');

  it('CONTROL - the stripping is load-bearing, the prose really does discuss writing', () => {
    expect(SOURCE).toMatch(/POST/);
    expect(code).not.toMatch(/POST/);
  });

  it('declares only GET routes', () => {
    const verbs = [...code.matchAll(/router\.(get|post|put|patch|delete)\(/g)].map((m) => m[1]);
    // POSITIVE CONTROL: the scan found the real routes, so an empty list cannot read as a pass.
    expect(verbs.length).toBe(3);
    expect(verbs.every((v) => v === 'get')).toBe(true);
  });

  it('declares no path under /outbound/, which :id next door would capture', () => {
    const paths = [...code.matchAll(/router\.get\(\s*'([^']+)'/g)].map((m) => m[1]);
    expect(paths).toContain('/api/admin/maya/outbound-history');
    expect(paths).toContain('/api/admin/maya/outbound-automation');
    expect(paths).toContain('/api/admin/maya/outbound-upcoming');
    for (const p of paths) expect(p).not.toMatch(/\/outbound\//);
  });

  it('imports nothing that can write or decide', () => {
    expect(code).not.toMatch(/approveOutbound|rejectOutbound|deliverOutbound|setSetting/);
  });

  /**
   * The upcoming surface is the one most likely to grow a "queue this" button, because a list of
   * ready drafts beside an empty approval queue is an obvious invitation. It must not: promotion
   * belongs to the render path, which has a gate on it, and a button here would route around that.
   */
  it('imports nothing that can promote a draft into the queue', () => {
    expect(code).not.toMatch(/enqueueExplorerDraft|enqueueOutbound|commitDraft|recommitDraft/);
  });

  it('is actually mounted, below the section gate like its sibling', async () => {
    const admin = fs.readFileSync(path.join(__dirname, '..', '..', 'adminRoutes.ts'), 'utf8');
    const gate = admin.indexOf('router.use(mgmtSectionGate)');
    const mount = admin.indexOf('router.use(mayaOutboundHistoryRoutes);');
    expect(mount).toBeGreaterThan(-1);
    // A sub-router mounted above the section gate escapes section scoping.
    expect(gate).toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(gate);
  });
});
