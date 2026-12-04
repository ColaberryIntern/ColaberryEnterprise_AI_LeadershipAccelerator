/**
 * Carry-forward invites (Dec 4): people who missed an earlier Open House and did not register
 * for the next one get one invite a week before it; never twice per event, never more than twice.
 */
const query = jest.fn();
const transaction = jest.fn(async (a: unknown, b?: unknown) => (typeof a === 'function' ? (a as any)({ id: 'tx' }) : (b as any)({ id: 'sp' })));
const createEmail = jest.fn();
const findOrCreate = jest.fn();
const admit = jest.fn();
const paid = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => query(...a), transaction: (...a: unknown[]) => (transaction as any)(...a) } }));
jest.mock('../../models', () => ({
  ScheduledEmail: { create: (...a: unknown[]) => createEmail(...a) },
  CampaignLead: { findOrCreate: (...a: unknown[]) => findOrCreate(...a) },
}));
jest.mock('../campaignMembership', () => ({ admitToCampaign: (...a: unknown[]) => admit(...a) }));
jest.mock('../openHouseFollowup', () => ({
  ...jest.requireActual('../openHouseFollowup'),
  findFollowupCampaign: async () => ({ id: 'camp-f', status: 'active', sequence_id: 'seq-f', settings: {} }),
  hasPaidMembership: (...a: unknown[]) => paid(...a),
}));

import { bookCarryForwardInvites, runCarryForwardInvites, carryForwardSendAt, inviteStep, CARRY_CANDIDATES_SQL, UPCOMING_SQL, MAX_CARRY_FORWARDS } from '../openHouseCarryForward';
import { OPEN_HOUSE_SIGNUP_URL } from '../openHouseFollowupCopy';

const quiet = () => undefined;
const NOW = new Date('2026-12-10T16:00:00Z'); // Dec 10, 10 AM CST: Dec 17 is 7 days away
const STEPS = [{ copy_key: 'thanks', audience: 'attended' }, { copy_key: 'catch_up', audience: 'missed' }, { copy_key: 'invite', audience: 'missed', subject: null, ai_instructions: 'x' }];
const PEOPLE = [{ lead_id: 5, email: 'nia@x.io', event_date: '2026-11-19', from_session_id: 'nov19', name: 'Nia Brown' }];

function db(opts: { upcoming?: any[]; people?: any[]; steps?: any[] } = {}) {
  query.mockImplementation(async (sql: string) => {
    if (sql === UPCOMING_SQL) return opts.upcoming ?? [{ id: 'dec17', session_date: '2026-12-17', start_time: '18:30', open_house_event_id: 'ev-17' }];
    if (/campaign_key' = 'open_house_countdown'/.test(sql)) return [{ id: 'camp-cd' }];
    if (/FROM follow_up_sequences/.test(sql)) return [{ steps: opts.steps ?? STEPS }];
    if (sql === CARRY_CANDIDATES_SQL) return opts.people ?? PEOPLE;
    return [];
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  admit.mockResolvedValue({ admitted: true, moved_from: [] });
  paid.mockResolvedValue(false);
  findOrCreate.mockResolvedValue([{ status: 'completed', update: jest.fn() }, false]);
});

describe('carryForwardSendAt / inviteStep', () => {
  it('10 AM Central a week before the event, or now when that has passed', () => {
    expect(carryForwardSendAt('2026-12-17', new Date('2026-12-08T12:00:00Z')).toISOString()).toBe('2026-12-10T16:00:00.000Z');
    expect(carryForwardSendAt('2026-12-17', new Date('2026-12-12T12:00:00Z')).toISOString()).toBe('2026-12-12T12:00:00.000Z');
  });
  it('finds the invite step, or none', () => {
    expect(inviteStep(STEPS as any)?.index).toBe(2);
    expect(inviteStep([{ copy_key: 'thanks' }] as any)).toBeNull();
    expect(inviteStep(null)).toBeNull();
  });
});

describe('bookCarryForwardInvites', () => {
  it('books one invite for the next Open House, tagged with the event it carries to', async () => {
    db();
    const r = await bookCarryForwardInvites({ now: NOW, log: quiet });
    expect(r).toMatchObject({ outcome: 'booked', upcoming_date: '2026-12-17', candidates: 1, booked: 1, errors: 0 });
    const row = createEmail.mock.calls[0][0];
    expect(row).toMatchObject({ lead_id: 5, campaign_id: 'camp-f', step_index: 2, status: 'pending', to_email: 'nia@x.io' });
    expect(row.scheduled_for.toISOString()).toBe('2026-12-10T16:00:00.000Z');
    expect(row.metadata).toMatchObject({ carry_forward_for: 'dec17', event_session_id: 'nov19', copy_key: 'invite', followup_track: 'missed', stop_if_paid: true, allowed_links: [OPEN_HOUSE_SIGNUP_URL] });
    expect(row.body).toContain('Thursday, December 17');
    expect(row.body).not.toMatch(/free|\$|discount/i);
  });

  it('skips a payer and someone in another running campaign (never pulls them out)', async () => {
    db({ people: [...PEOPLE, { ...PEOPLE[0], lead_id: 6, email: 'o@x.io' }] });
    paid.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    admit.mockResolvedValueOnce({ admitted: false, in_campaign: 'AL1' });
    const r = await bookCarryForwardInvites({ now: NOW, log: quiet });
    expect(r).toMatchObject({ candidates: 2, paid: 1, held_in_other_campaign: 1, booked: 0 });
    expect(admit).toHaveBeenCalledWith('camp-f', 6);
    expect(createEmail).not.toHaveBeenCalled();
  });

  it('dry run counts and writes nothing', async () => {
    db();
    const r = await bookCarryForwardInvites({ now: NOW, dryRun: true, log: quiet });
    expect(r).toMatchObject({ outcome: 'dry_run', booked: 1 });
    expect(createEmail).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
  });

  it('nothing when no Open House is in the window, or the sequence has no invite step', async () => {
    db({ upcoming: [] });
    expect((await bookCarryForwardInvites({ now: NOW, log: quiet })).outcome).toBe('no_upcoming');
    db({ steps: [{ copy_key: 'thanks' }] });
    expect((await bookCarryForwardInvites({ now: NOW, log: quiet })).outcome).toBe('no_invite_step');
    expect(createEmail).not.toHaveBeenCalled();
  });

  it('one failed person does not stop the rest', async () => {
    db({ people: [PEOPLE[0], { ...PEOPLE[0], lead_id: 7, email: 'p@x.io' }] });
    createEmail.mockRejectedValueOnce(new Error('unique violation')).mockResolvedValueOnce({});
    const r = await bookCarryForwardInvites({ now: NOW, log: quiet });
    expect(r).toMatchObject({ booked: 1, errors: 1 });
  });

  it('the run wrapper never throws', async () => {
    query.mockRejectedValue(new Error('db down'));
    await expect(runCarryForwardInvites({ now: NOW, log: quiet })).resolves.toBeNull();
  });
});

describe('the eligibility SQL (idempotency and the caps)', () => {
  it('never twice for the same event, never more than the cap, never someone registered or recently emailed', () => {
    expect(CARRY_CANDIDATES_SQL).toMatch(/carry_forward_for' = CAST\(:upcomingSid AS text\)/);
    expect(CARRY_CANDIDATES_SQL).toMatch(/metadata \? 'carry_forward_for'\) < CAST\(:maxCarry AS int\)/);
    expect(CARRY_CANDIDATES_SQL).toMatch(/open_house_registrations r WHERE r\.event_id = :upcomingEvent/);
    expect(CARRY_CANDIDATES_SQL).toMatch(/status IN \('pending', 'processing', 'paused'\)/);
    expect(CARRY_CANDIDATES_SQL).toMatch(/NOT LIKE '%@colaberry\.com'/);
    expect(CARRY_CANDIDATES_SQL).toMatch(/followup_track' = 'attended' AND a\.metadata->>'event_date' > m\.event_date/);
    expect(MAX_CARRY_FORWARDS).toBe(2);
  });
});
