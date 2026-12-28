import { Op } from 'sequelize';
import EnterpriseIntake from '../../../models/EnterpriseIntake';
import { ConnectSession, EnterpriseIntakeDraft } from '../../../models/synapseConnectModels';
import { draftCount, leadStages, modelReads, stagesFrom, type LeadStageReads } from '../connectStages';

/** SC9.3: the stage line both surfaces show: opened the card, signed up, intake n of N (or sent), demo started. */
const base = { openedCard: false, signedUp: false, draft: null, intakeSent: false, demoStarted: false };
const labels = (f: Parameters<typeof stagesFrom>[0]) => stagesFrom(f).map((s) => `${s.done ? '+' : '-'}${s.label}`);

describe('stagesFrom', () => {
  it('nothing yet', () => {
    expect(labels(base)).toEqual(['-Opened the card', '-Signed up', '-Intake not started', '-Demo not started']);
  });
  it('opened and signed up, intake 3 of 4', () => {
    expect(labels({ ...base, openedCard: true, signedUp: true, draft: { done: 3, total: 4 } }))
      .toEqual(['+Opened the card', '+Signed up', '-Intake 3 of 4', '-Demo not started']);
  });
  it('sent wins over a draft count; demo started', () => {
    expect(labels({ ...base, openedCard: true, signedUp: true, draft: { done: 4, total: 4 }, intakeSent: true, demoStarted: true }))
      .toEqual(['+Opened the card', '+Signed up', '+Intake sent', '+Demo started']);
  });
  it('keys stay in order for both surfaces', () => {
    expect(stagesFrom(base).map((s) => s.key)).toEqual(['card', 'signup', 'intake', 'demo']);
  });
});

describe('draftCount', () => {
  it('counts steps done by the completeness rule (the client-site meter)', () => {
    expect(draftCount({})).toEqual({ done: 1, total: 4 });
    expect(draftCount({ fullName: 'D', email: 'd@example.com', company: 'R', process: 'P' })).toEqual({ done: 3, total: 4 });
    expect(draftCount({ fullName: 'D', email: 'd@example.com', company: 'R', process: 'P', phone: '214-555-0100', consentContact: true })).toEqual({ done: 4, total: 4 });
  });
});

describe('leadStages (the lead page)', () => {
  const reads = (over: Partial<LeadStageReads> = {}): LeadStageReads & Record<string, jest.Mock> => ({
    visited: jest.fn(async () => false), signedUp: jest.fn(async () => false),
    latestDraft: jest.fn(async () => null), latestIntake: jest.fn(async () => null), ...over,
  }) as never;
  const line = async (r: LeadStageReads) => (await leadStages(7, r)).map((s) => `${s.done ? '+' : '-'}${s.label}`);

  it('asks every read for this lead only', async () => {
    const r = reads();
    await leadStages(7, r);
    for (const k of ['visited', 'signedUp', 'latestDraft', 'latestIntake']) expect(r[k]).toHaveBeenCalledWith(7);
  });
  it('a lead with nothing: every stage open', async () => {
    expect(await line(reads())).toEqual(['-Opened the card', '-Signed up', '-Intake not started', '-Demo not started']);
  });
  it('visited the card but never signed up: only the first stage is done', async () => {
    expect(await line(reads({ visited: async () => true })))
      .toEqual(['+Opened the card', '-Signed up', '-Intake not started', '-Demo not started']);
  });
  it('visited and signed up with a draft at 3 of 4', async () => {
    expect(await line(reads({ visited: async () => true, signedUp: async () => true,
      latestDraft: async () => ({ answers: { fullName: 'D', email: 'd@example.com', company: 'R', process: 'P' }, promoted_intake_id: null }) })))
      .toEqual(['+Opened the card', '+Signed up', '-Intake 3 of 4', '-Demo not started']);
  });
  it('a sent draft and a started demo', async () => {
    expect(await line(reads({ visited: async () => true, signedUp: async () => true,
      latestDraft: async () => ({ answers: {}, promoted_intake_id: 'i-1' }), latestIntake: async () => ({ demo_started_at: new Date() }) })))
      .toEqual(['+Opened the card', '+Signed up', '+Intake sent', '+Demo started']);
  });
  it('an intake from the public form with no draft still reads as sent', async () => {
    expect((await line(reads({ latestIntake: async () => ({ demo_started_at: null }) })))[2]).toBe('+Intake sent');
  });
  it('a failing read rejects (the route logs it and answers 500)', async () => {
    await expect(leadStages(7, reads({ latestIntake: async () => { throw new Error('db down'); } }))).rejects.toThrow('db down');
  });
});

describe('modelReads (through the models, never raw SQL)', () => {
  afterEach(() => jest.restoreAllMocks());
  it('reads the visit, the signup, the newest draft and the newest intake by lead id', async () => {
    const visit = jest.spyOn(ConnectSession, 'findOne').mockResolvedValue(null);
    const draft = jest.spyOn(EnterpriseIntakeDraft, 'findOne').mockResolvedValue({ get: () => ({ answers: {}, promoted_intake_id: null }) } as never);
    const intake = jest.spyOn(EnterpriseIntake, 'findOne').mockResolvedValue(null);
    expect(await modelReads.visited(7)).toBe(false);
    expect(await modelReads.signedUp(7)).toBe(false);
    expect(await modelReads.latestDraft(7)).toEqual({ answers: {}, promoted_intake_id: null });
    expect(await modelReads.latestIntake(7)).toBeNull();
    expect(visit.mock.calls[0][0]).toMatchObject({ where: { lead_id: 7 } });
    expect(visit.mock.calls[1][0]).toMatchObject({ where: { lead_id: 7, signup_email: { [Op.ne]: null } } });
    expect(draft.mock.calls[0][0]).toMatchObject({ where: { lead_id: 7 }, order: [['created_at', 'DESC']] });
    expect(intake.mock.calls[0][0]).toMatchObject({ where: { lead_id: 7 }, order: [['createdAt', 'DESC']] });
  });
});
