/**
 * EP3.2 AI training seats, service level (database and mailer mocked):
 *  - a free seat sends the invite once; past the limit it waits as pending and the mailer is called 0 times;
 *  - someone already learning is 409; a replayed key sends nothing new; a second invite to the same email is 409;
 *  - a failed send puts the invite back to pending (no claim it was sent, no automatic retry);
 *  - staff approve sends ONCE even if approved twice; a failed approval reverts and is 503; decline; seats upsert;
 *  - the client screen's seatsUsed equals the learners listed; seats and waiting invites are walled reads.
 */
import { UniqueConstraintError } from 'sequelize';

const mockInvite = jest.fn();
const mockUpdate = jest.fn();
const mockFindOne = jest.fn();
const mockOrgFind = jest.fn();
const mockClientRead = jest.fn();
const mockClientFindOne = jest.fn();
const mockStaffRead = jest.fn();
const mockRoster = jest.fn();
const db = { roster: [] as string[], seats: 0 as number | null, sentNotLearning: 0, replay: null as null | { id: string; status: string }, insertError: null as Error | null, flipped: [] as Array<{ email: string }>, raised: 3, raiseError: null as Error | null };
const mockQuery = jest.fn(async (sql: string, _opts?: unknown) => { void _opts;
  if (/GREATEST\(client_training\.seats/.test(sql)) { if (db.raiseError) throw db.raiseError; return [{ seats: db.raised }]; }
  if (/pg_advisory_xact_lock/.test(sql)) return [{ locked: '' }];
  if (/WHERE org_id = :orgId AND client_key = :clientKey/.test(sql)) return db.replay ? [db.replay] : [];
  if (/SELECT lower\(email\) AS email FROM org_members/.test(sql)) return db.roster.map((email) => ({ email }));
  if (/SELECT seats FROM client_training/.test(sql)) return db.seats === null ? [] : [{ seats: db.seats }];
  if (/SELECT COUNT\(\*\) AS n FROM client_training_invites/.test(sql)) return [{ n: String(db.sentNotLearning) }];
  if (/INSERT INTO client_training_invites/.test(sql)) { if (db.insertError) throw db.insertError; return [{ id: 'inv-1' }]; }
  if (/UPDATE client_training_invites SET status = 'sent'/.test(sql)) return db.flipped;
  return [];
});
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...(a as [string, unknown])), transaction: (fn: (t: unknown) => unknown) => fn('tx') },
}));
jest.mock('../../../models', () => ({
  ClientTraining: { name: 'ClientTraining' },
  ClientTrainingInvite: { name: 'ClientTrainingInvite', update: (...a: unknown[]) => mockUpdate(...a), findOne: (...a: unknown[]) => mockFindOne(...a) },
  Organization: { findByPk: (...a: unknown[]) => mockOrgFind(...a) },
}));
jest.mock('../clientTeamWrites', () => ({ inviteColleague: (...a: unknown[]) => mockInvite(...a) }));
jest.mock('../../orgService', () => ({ getRoster: (...a: unknown[]) => mockRoster(...a) }));
jest.mock('../clientPortalReads', () => ({
  clientRead: (...a: unknown[]) => mockClientRead(...a), clientFindOne: (...a: unknown[]) => mockClientFindOne(...a), staffRead: (...a: unknown[]) => mockStaffRead(...a),
}));

/* eslint-disable import/first */
import { requestTrainingInvite, inviteThroughSeats, inviteSchema } from '../clientTrainingWrites';
import { approveInvite, declineInvite, setSeats } from '../staffTraining';
import { clientTrainingScreen } from '../clientTraining';
import { TrainingRefused, hasFreeSeat } from '../trainingShared';
/* eslint-enable import/first */

const ORG = 'org-a';
const row = (v: Record<string, unknown>) => ({ ...v, get: (k: string) => v[k] });
const refusal = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as TrainingRefused; } throw new Error('expected a refusal'); };
const ask = (email = 'dana@client.test', clientKey = 'k1') => requestTrainingInvite(ORG, 'owner-enr', inviteSchema.parse({ email, clientKey }));

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(db, { roster: ['jordan@client.test'], seats: 2, sentNotLearning: 0, replay: null, insertError: null, flipped: [], raised: 3, raiseError: null });
  mockInvite.mockResolvedValue({ email: 'dana@client.test', role: 'viewer' });
  mockOrgFind.mockResolvedValue(row({ owner_enrollment_id: 'owner-enr' }));
});

describe('EP3.2 seat math', () => {
  it('a seat is free only while learners plus sent-but-not-yet-learning are below the count', () => {
    expect(hasFreeSeat(2, 1, 0)).toBe(true);
    expect(hasFreeSeat(2, 1, 1)).toBe(false);
    expect(hasFreeSeat(0, 0, 0)).toBe(false);
  });
});

describe('EP3.2 the client invites a colleague', () => {
  it('a free seat: sent, the invite (sign-in link) goes out once, under the company lock', async () => {
    expect(await ask()).toEqual({ status: 'sent', created: true });
    expect(mockInvite).toHaveBeenCalledTimes(1);
    expect(mockInvite).toHaveBeenCalledWith(ORG, 'owner-enr', { email: 'dana@client.test', role: 'viewer' });
    expect(mockQuery.mock.calls[0][0]).toMatch(/pg_advisory_xact_lock\(hashtext\(:orgId\)\)/);
  });

  it('past the seat count: pending, and NO email (mailer called 0 times)', async () => {
    db.seats = 1;
    expect(await ask()).toEqual({ status: 'pending', created: true, reason: 'no_seat' });
    db.seats = 2; db.sentNotLearning = 1; // the last seat is already taken by an invite not yet accepted
    expect(await ask('sam@client.test', 'k2')).toEqual({ status: 'pending', created: true, reason: 'no_seat' });
    db.seats = null; // staff never set seats: nothing is free
    expect(await ask('lee@client.test', 'k3')).toEqual({ status: 'pending', created: true, reason: 'no_seat' });
    expect(mockInvite).toHaveBeenCalledTimes(0);
  });

  it('already learning 409; a replayed key sends nothing new; the same email twice 409', async () => {
    expect((await refusal(ask('JORDAN@client.test')))!.status).toBe(409);
    db.replay = { id: 'inv-1', status: 'sent' };
    expect(await ask()).toEqual({ status: 'sent', created: false });
    // A replay of an invite Colaberry declined is refused with its reason, never shown as sent or as waiting.
    db.replay = { id: 'inv-1', status: 'declined' };
    const declined = await refusal(ask());
    expect([declined!.status, declined!.message]).toEqual([409, 'Colaberry declined a seat for that colleague. Ask your Colaberry team.']);
    db.replay = null; db.insertError = new UniqueConstraintError({});
    expect((await refusal(ask('dana@client.test', 'k9')))!.status).toBe(409);
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it('a failed send goes back to pending (never claimed as sent), and is not retried automatically', async () => {
    mockInvite.mockRejectedValueOnce(new Error('account creation failed'));
    expect(await ask()).toEqual({ status: 'pending', created: true, reason: 'send_failed' });
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', sent_at: null }), { where: { id: 'inv-1', org_id: ORG, status: 'sent' } });
    expect(mockInvite).toHaveBeenCalledTimes(1);
  });
});

describe('EP3.2 the Team and access invite goes through the same seats (verifier attempt 1)', () => {
  it('seats full: a Team invite waits, and NO email (inviteColleague called 0 times)', async () => {
    db.seats = 1; // jordan already holds the one seat
    expect(await inviteThroughSeats(ORG, 'owner-enr', { email: 'dana@client.test', role: 'contributor', clientKey: 'team:x' })).toEqual({ status: 'pending', created: true, reason: 'no_seat' });
    expect(mockInvite).toHaveBeenCalledTimes(0);
    const insert = mockQuery.mock.calls.find((c) => /INSERT INTO client_training_invites/.test(c[0]))!;
    expect(insert[1]).toMatchObject({ replacements: expect.objectContaining({ role: 'contributor', status: 'pending' }) });
  });

  it('a free seat: sent with the role asked for; approval later sends the stored role', async () => {
    expect((await inviteThroughSeats(ORG, 'owner-enr', { email: 'dana@client.test', role: 'contributor', clientKey: 'team:y' })).status).toBe('sent');
    expect(mockInvite).toHaveBeenCalledWith(ORG, 'owner-enr', { email: 'dana@client.test', role: 'contributor' });
    db.flipped = [{ email: 'sam@client.test', portal_role: 'contributor' } as never];
    await approveInvite(ORG, 'inv-2', 'karun');
    expect(mockInvite).toHaveBeenLastCalledWith(ORG, 'owner-enr', { email: 'sam@client.test', role: 'contributor' });
  });
});

describe('EP3.2 staff approve, decline, seats', () => {
  it('approve sends once even if approved twice', async () => {
    db.flipped = [{ email: 'dana@client.test' }];
    expect(await approveInvite(ORG, 'inv-1', 'karun')).toEqual({ sent: true, status: 'sent', seats: 3 });
    db.flipped = []; // the second approval flips nothing
    mockFindOne.mockResolvedValueOnce(row({ status: 'sent' }));
    expect(await approveInvite(ORG, 'inv-1', 'karun')).toEqual({ sent: false, status: 'sent' });
    expect(mockInvite).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.find((c) => /UPDATE client_training_invites SET status = 'sent'/.test(c[0]))![0]).toMatch(/AND status = 'pending'/);
  });

  it('a failed approval reverts to pending and is 503; an unknown invite is 404', async () => {
    db.flipped = [{ email: 'dana@client.test' }];
    mockInvite.mockRejectedValueOnce(new Error('mail down'));
    expect((await refusal(approveInvite(ORG, 'inv-1', 'karun')))!.status).toBe(503);
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', sent_at: null }), { where: { id: 'inv-1', org_id: ORG, status: 'sent' } });
    db.flipped = [];
    mockFindOne.mockResolvedValueOnce(null);
    expect((await refusal(approveInvite(ORG, 'nope', 'karun')))!.status).toBe(404);
  });

  it('follow-up (EP3.3 "3 / 2"): approving raises the seat count to cover everyone holding a seat, never lowers it', async () => {
    db.flipped = [{ email: 'dana@client.test' }];
    expect(await approveInvite(ORG, 'inv-1', 'karun')).toEqual({ sent: true, status: 'sent', seats: 3 });
    const raise = mockQuery.mock.calls.find((c) => /GREATEST\(client_training\.seats/.test(c[0]))!;
    // counts learners plus sent-not-yet-learning once (the same rule as the seat decision), only ever raises, makes it visible
    expect(raise[0]).toMatch(/COUNT\(\*\) FROM org_members WHERE org_id = :orgId/);
    expect(raise[0]).toMatch(/status = 'sent'\s+AND lower\(email\) NOT IN \(SELECT lower\(email\) FROM org_members WHERE org_id = :orgId\)/);
    expect(raise[0]).toMatch(/ON CONFLICT \(org_id\) DO UPDATE SET seats = GREATEST\(client_training\.seats, EXCLUDED\.seats\), client_visible = true/);
    expect(raise[1]).toMatchObject({ replacements: { orgId: ORG } });
    // the raise runs only after the invite was sent
    expect(mockInvite.mock.invocationCallOrder[0]).toBeLessThan(mockQuery.mock.invocationCallOrder[mockQuery.mock.calls.indexOf(raise)]);
  });

  it('follow-up: no raise when the approval flips nothing or the send fails', async () => {
    db.flipped = [];
    mockFindOne.mockResolvedValueOnce(row({ status: 'sent' }));
    await approveInvite(ORG, 'inv-1', 'karun');
    db.flipped = [{ email: 'dana@client.test' }];
    mockInvite.mockRejectedValueOnce(new Error('mail down'));
    await refusal(approveInvite(ORG, 'inv-1', 'karun'));
    expect(mockQuery.mock.calls.some((c) => /GREATEST/.test(c[0]))).toBe(false);
  });

  it('follow-up: a failed raise never un-sends the invite (still sent, seats null, logged)', async () => {
    db.flipped = [{ email: 'dana@client.test' }];
    db.raiseError = Object.assign(new Error('db down'), { name: 'ConnectionError' });
    const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await approveInvite(ORG, 'inv-1', 'karun')).toEqual({ sent: true, status: 'sent', seats: null });
    expect(mockUpdate).not.toHaveBeenCalled();
    const logged = [...spy.mock.calls, ...err.mock.calls, ...warn.mock.calls].map((c) => String(c[0])).join('\n');
    expect(logged).toMatch(/client_training_seats_raise_failed/);
    spy.mockRestore(); err.mockRestore(); warn.mockRestore();
  });

  it('decline only a waiting invite; seats are an upsert that makes the count visible', async () => {
    mockUpdate.mockResolvedValueOnce([1]);
    expect(await declineInvite(ORG, 'inv-1', 'karun')).toEqual({ status: 'declined' });
    expect(mockUpdate.mock.calls[0][1]).toEqual({ where: { id: 'inv-1', org_id: ORG, status: 'pending' } });
    await setSeats(ORG, 5);
    const sql = mockQuery.mock.calls.find((c) => /INSERT INTO client_training /.test(c[0]))![0];
    expect(sql).toMatch(/ON CONFLICT \(org_id\) DO UPDATE SET seats = EXCLUDED.seats, client_visible = true/);
  });
});

describe('EP3.2 the client screen', () => {
  it('seatsUsed equals the learners listed; walled reads; only an admin invites; the training link', async () => {
    mockClientFindOne.mockResolvedValueOnce(row({ seats: 5 }));
    mockRoster.mockResolvedValueOnce([{ name: 'Jordan Lee', band_rung: 'AI Enabled II', readiness: 64, streak: 3 }, { name: 'Sam', band_rung: 'AI Builder I', readiness: 20, streak: 0 }]);
    mockClientRead.mockResolvedValueOnce([row({ id: 'w1', email: 'dana@client.test', created_at: new Date('2026-11-30T10:00:00Z') })]);
    const out = await clientTrainingScreen(ORG, 'contributor');
    expect(out.seatsUsed).toBe(out.learners.length);
    expect(out).toMatchObject({ seats: 5, seatsUsed: 2, canInvite: false, trainingUrl: '/portal/today', waiting: [{ email: 'dana@client.test' }] });
    expect(mockClientFindOne.mock.calls[0].slice(0, 2)).toEqual([expect.objectContaining({ name: 'ClientTraining' }), ORG]);
    expect(mockClientRead.mock.calls[0].slice(1, 3)).toEqual([ORG, { status: 'pending' }]);
    expect(mockRoster).toHaveBeenCalledWith(ORG);
  });
});
