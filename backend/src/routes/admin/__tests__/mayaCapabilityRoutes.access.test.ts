import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

/**
 * M37 routes: who may see, promote and revert Maya's capabilities. The service is mocked; its decisions are covered
 * in services/maya/__tests__/mayaPromotion.test.ts. This file is about the route boundary only.
 */
const mockPromote = jest.fn();
const mockRevert = jest.fn();
const mockSetState = jest.fn();
const mockCurrentState = jest.fn();
jest.mock('../../../services/maya/mayaPromotion', () => {
  const actual = jest.requireActual('../../../services/maya/mayaPromotion');
  return {
    ...actual,
    resolveAllMayaModes: jest.fn(async () => [{ capability: 'respondToExplorerDm', mode: 'live', reason: 'default_live' }]),
    readPromotionRecord: jest.fn(async () => ({ capabilities: {}, history: [] })),
    promoteMayaCapability: (...a: unknown[]) => mockPromote(...a),
    revertMayaCapability: (...a: unknown[]) => mockRevert(...a),
    setMayaCapabilityState: (...a: unknown[]) => mockSetState(...a),
    currentCapabilityState: (...a: unknown[]) => mockCurrentState(...a),
  };
});

/**
 * The evidence floor's READER is mocked here for the same reason the promotion service is: this
 * file is about the route boundary. What the floor decides is covered in
 * services/maya/__tests__/sendEmailEvidenceFloor.test.ts, and that the gate bites is covered in
 * mayaPromotionEvidenceFloor.test.ts. `evaluateStanding` is deliberately the REAL one, so the
 * shape this route serves cannot drift from the shape the floor produces.
 */
const mockEvidence = jest.fn();
jest.mock('../../../services/maya/sendEmailEvidenceFloor', () => {
  const actual = jest.requireActual('../../../services/maya/sendEmailEvidenceFloor');
  return { ...actual, readSendEmailEvidence: () => mockEvidence() };
});

import routes from '../mayaCapabilityRoutes';
import { EvidenceFloorNotMetError } from '../../../services/maya/mayaPromotion';
import { evaluateStanding } from '../../../services/maya/sendEmailEvidenceFloor';
import { env } from '../../../config/env';

const token = (email: string, role: string) => `Bearer ${jwt.sign({ sub: 'u1', email, role }, env.jwtSecret, { expiresIn: '5m' })}`;
const ALI = token('ali@colaberry.com', 'admin');
const OTHER_ADMIN = token('ops@colaberry.com', 'admin');

function app(): Express {
  const a = express();
  a.use(express.json());
  a.use(routes);
  return a;
}

beforeEach(() => {
  mockPromote.mockReset().mockResolvedValue({ capability: 'sendInAppWelcome', state: 'live', changed: true });
  mockRevert.mockReset().mockResolvedValue({ capability: 'sendInAppWelcome', state: 'shadow', changed: true });
  mockSetState.mockReset().mockResolvedValue({ capability: 'sendDocument', state: 'review', changed: true });
  // The route reads the CURRENT state to work out whether the request widens or narrows, so
  // every test below has to say where the capability is starting from.
  mockCurrentState.mockReset().mockResolvedValue('shadow');
  // The real production standing on 2026-12-06, the day Ali set the floor.
  mockEvidence.mockReset().mockResolvedValue(evaluateStanding({ decisions: 9, rejections: 2 }));
});

describe('GET /api/admin/maya/capabilities', () => {
  it('401 without a token', async () => {
    expect((await request(app()).get('/api/admin/maya/capabilities')).status).toBe(401);
  });
  it('200 for an admin, with modes and promotions', async () => {
    const res = await request(app()).get('/api/admin/maya/capabilities').set('Authorization', OTHER_ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.modes[0]).toMatchObject({ capability: 'respondToExplorerDm', mode: 'live' });
  });
});

describe('POST promote', () => {
  const url = '/api/admin/maya/capabilities/sendInAppWelcome/promote';
  it('401 without a token', async () => {
    expect((await request(app()).post(url).send({ review_note: 'ok to go' })).status).toBe(401);
  });
  it('403 for an admin who is not Ali or a super_admin (nobody else promotes)', async () => {
    const res = await request(app()).post(url).set('Authorization', OTHER_ADMIN).send({ review_note: 'ok to go' });
    expect(res.status).toBe(403);
    expect(mockPromote).not.toHaveBeenCalled();
  });
  it('400 with no review note, and nothing is promoted', async () => {
    const res = await request(app()).post(url).set('Authorization', ALI).send({});
    expect(res.status).toBe(400);
    expect(mockPromote).not.toHaveBeenCalled();
  });
  it('400 for an unknown capability', async () => {
    // This used to probe `sendEmail`, which did not exist. MR2 added it, so the probe moved to a
    // name nothing will ever register - otherwise the next capability to ship silently turns this
    // assertion into a test of its own existence rather than of the unknown-name rejection.
    const res = await request(app()).post('/api/admin/maya/capabilities/notACapability/promote').set('Authorization', ALI).send({ review_note: 'ok to go' });
    expect(res.status).toBe(400);
    expect(mockPromote).not.toHaveBeenCalled();
  });
  it('200 for sendEmail, because MR2 registered it as a real capability', async () => {
    // The inverse of the assertion above, and the reason it had to move: before MR2 this route
    // rejected `sendEmail` as unknown. That rejection WAS the proof the capability was missing,
    // so turning it into a 200 is the proof it now exists and is promotable through the same
    // reviewed path as every other one. Promotion still requires Ali or a super_admin, still
    // requires a note, and still leaves the capability in shadow until the M29 flags are on.
    const res = await request(app()).post('/api/admin/maya/capabilities/sendEmail/promote').set('Authorization', ALI).send({ review_note: 'Reviewed the shadow drafts' });
    expect(res.status).toBe(200);
    expect(mockPromote).toHaveBeenCalledWith('sendEmail', { reviewerId: 'ali@colaberry.com', reviewNote: 'Reviewed the shadow drafts' });
  });
  it('403 for sendEmail when the admin is not Ali or a super_admin', async () => {
    // The new capability is the one that can reach a stranger's inbox, so it must not be
    // promotable by any admin who happens to be signed in.
    const res = await request(app()).post('/api/admin/maya/capabilities/sendEmail/promote').set('Authorization', OTHER_ADMIN).send({ review_note: 'ok to go' });
    expect(res.status).toBe(403);
    expect(mockPromote).not.toHaveBeenCalled();
  });
  it('200 for Ali; the reviewer is the token identity, never a body field', async () => {
    const res = await request(app()).post(url).set('Authorization', ALI).send({ review_note: 'Reviewed it', reviewerId: 'someone-else' });
    expect(res.status).toBe(200);
    expect(mockPromote).toHaveBeenCalledWith('sendInAppWelcome', { reviewerId: 'ali@colaberry.com', reviewNote: 'Reviewed it' });
  });
});

describe('POST state - the three-way setter, where authority depends on the DIRECTION', () => {
  const url = '/api/admin/maya/capabilities/sendDocument/state';

  it('401 without a token', async () => {
    expect((await request(app()).post(url).send({ state: 'live', review_note: 'ok then' })).status).toBe(401);
  });

  it('400 for a state that is not one of the three', async () => {
    const res = await request(app()).post(url).set('Authorization', ALI).send({ state: 'off', review_note: 'ok then' });
    expect(res.status).toBe(400);
    expect(mockSetState).not.toHaveBeenCalled();
  });

  it('400 with no review note', async () => {
    const res = await request(app()).post(url).set('Authorization', ALI).send({ state: 'review' });
    expect(res.status).toBe(400);
    expect(mockSetState).not.toHaveBeenCalled();
  });

  it('400 for an unknown capability', async () => {
    const res = await request(app()).post('/api/admin/maya/capabilities/notACapability/state')
      .set('Authorization', ALI).send({ state: 'review', review_note: 'ok then' });
    expect(res.status).toBe(400);
    expect(mockSetState).not.toHaveBeenCalled();
  });

  it('409 for a capability that is refused by name, with a sentence rather than a 500', async () => {
    // SMS is not a dial in the off position, it is the absence of a dial. The status code says
    // "this is a decision", not "this broke".
    const res = await request(app()).post('/api/admin/maya/capabilities/sendSmsSummary/state')
      .set('Authorization', ALI).send({ state: 'live', review_note: 'turning it on' });
    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('CapabilityRefused');
    expect(mockSetState).not.toHaveBeenCalled();
  });

  it('403 when an admin who is not Ali tries to RAISE a capability', async () => {
    mockCurrentState.mockResolvedValue('shadow');
    const res = await request(app()).post(url).set('Authorization', OTHER_ADMIN)
      .send({ state: 'live', review_note: 'turning it up' });
    expect(res.status).toBe(403);
    expect(res.body.error_class).toBe('AuthError');
    expect(mockSetState).not.toHaveBeenCalled();
  });

  it('200 when the SAME admin LOWERS one, because silencing her must never wait on one person', async () => {
    mockCurrentState.mockResolvedValue('live');
    mockSetState.mockResolvedValue({ capability: 'sendDocument', state: 'review', changed: true });
    const res = await request(app()).post(url).set('Authorization', OTHER_ADMIN)
      .send({ state: 'review', review_note: 'pulling it back during an incident' });
    expect(res.status).toBe(200);
    expect(mockSetState).toHaveBeenCalledWith('sendDocument', 'review',
      { reviewerId: 'ops@colaberry.com', reviewNote: 'pulling it back during an incident', expectedFrom: 'live' });
  });

  it('200 when Ali raises one; the reviewer is the token identity, never a body field', async () => {
    mockCurrentState.mockResolvedValue('shadow');
    const res = await request(app()).post(url).set('Authorization', ALI)
      .send({ state: 'review', review_note: 'holding outbound', reviewerId: 'someone-else' });
    expect(res.status).toBe(200);
    expect(mockSetState).toHaveBeenCalledWith('sendDocument', 'review',
      { reviewerId: 'ali@colaberry.com', reviewNote: 'holding outbound', expectedFrom: 'shadow' });
  });

  it('a super_admin may raise too, matching requireCoryAuthorized exactly', async () => {
    mockCurrentState.mockResolvedValue('shadow');
    const res = await request(app()).post(url).set('Authorization', token('ops2@colaberry.com', 'super_admin'))
      .send({ state: 'live', review_note: 'approved in the console' });
    expect(res.status).toBe(200);
  });

  it('a sideways set is not a raise, so any admin may make it', async () => {
    mockCurrentState.mockResolvedValue('review');
    const res = await request(app()).post(url).set('Authorization', OTHER_ADMIN)
      .send({ state: 'review', review_note: 'no change, confirming' });
    expect(res.status).toBe(200);
  });
});

describe('POST revert', () => {
  const url = '/api/admin/maya/capabilities/respondToExplorerDm/revert';
  it('any admin may silence a capability', async () => {
    const res = await request(app()).post(url).set('Authorization', OTHER_ADMIN).send({ review_note: 'Pausing her' });
    expect(res.status).toBe(200);
    expect(mockRevert).toHaveBeenCalledWith('respondToExplorerDm', { reviewerId: 'ops@colaberry.com', reviewNote: 'Pausing her' });
  });
  it('401 without a token', async () => {
    expect((await request(app()).post(url).send({ review_note: 'Pausing her' })).status).toBe(401);
  });
});

describe('the sendEmail evidence floor at the route boundary', () => {
  it('GET carries the standing, so nobody has to attempt a promotion to see where it stands', async () => {
    const res = await request(app()).get('/api/admin/maya/capabilities').set('Authorization', OTHER_ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.sendEmailEvidence).toMatchObject({
      decisions: 9, rejections: 2, decisionsShort: 11, rejectionsShort: 3, meetsFloor: false,
    });
  });

  it('GET STILL SERVES THE MODES when the standing cannot be read', async () => {
    // The regression this prevents is one I introduced writing it: until the standing existed
    // this route read a single settings row, and adding two COUNT queries made a database
    // hiccup able to 500 the whole capability console - including the revert control, the one
    // thing that has to work during an incident. The standing is a display; it degrades alone.
    mockEvidence.mockRejectedValue(new Error('connection terminated'));

    const res = await request(app()).get('/api/admin/maya/capabilities').set('Authorization', OTHER_ADMIN);

    expect(res.status).toBe(200);
    expect(res.body.modes[0]).toMatchObject({ capability: 'respondToExplorerDm' });
    expect(res.body.sendEmailEvidence).toBeNull();
  });

  it('409 with the counts, NOT a 500, when the floor refuses a promotion', async () => {
    // `fail()` answers everything else with 500 and "Maya capability request failed". That
    // wording would be a lie here: nothing failed, a recorded decision of Ali's said not yet.
    const standing = evaluateStanding({ decisions: 9, rejections: 2 });
    mockPromote.mockRejectedValue(new EvidenceFloorNotMetError(standing));

    const res = await request(app()).post('/api/admin/maya/capabilities/sendEmail/promote')
      .set('Authorization', ALI).send({ review_note: 'Looks good to me' });

    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('EvidenceFloorNotMet');
    expect(res.body.standing).toMatchObject({ decisions: 9, decisionsShort: 11 });
    expect(res.body.error).toContain('9 of 20 decisions');
  });

  it('409 on the three-way setter too, which is the other way to reach live', async () => {
    mockCurrentState.mockResolvedValue('review');
    mockSetState.mockRejectedValue(new EvidenceFloorNotMetError(evaluateStanding({ decisions: 9, rejections: 2 })));

    const res = await request(app()).post('/api/admin/maya/capabilities/sendEmail/state')
      .set('Authorization', ALI).send({ state: 'live', review_note: 'turning it on' });

    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('EvidenceFloorNotMet');
  });

  it('CONTROL: a genuine failure is still a 500, not dressed up as a floor refusal', async () => {
    // Without this, the handler could answer 409 for everything and both tests above would pass
    // while real errors were being reported as "not enough evidence yet".
    mockPromote.mockRejectedValue(new Error('postgres is on fire'));

    const res = await request(app()).post('/api/admin/maya/capabilities/sendEmail/promote')
      .set('Authorization', ALI).send({ review_note: 'Looks good to me' });

    expect(res.status).toBe(500);
    expect(res.body.error_class).not.toBe('EvidenceFloorNotMet');
  });
});
