/**
 * W28 (Ali, 2026-11-20): the Enterprise intake. "Book a demo pilot" -> a short form -> the
 * AI interview, typed or by phone. Decisions: interview right after the form (Q1 A), time
 * figure from their own numbers (Q2 A), a new Enterprise agent with its own number (Q3 A).
 */
const mockEnv: Record<string, unknown> = {};
const mockCreateLead = jest.fn();
const mockCapture = jest.fn();
const mockRunTurn = jest.fn();
const mockCallback = jest.fn();
const mockIntakeCreate = jest.fn();
const mockIntakeFindOne = jest.fn();
const mockIntakeFindByPk = jest.fn();
const mockIntakeUpdate = jest.fn();

jest.mock('../../../config/env', () => ({ env: mockEnv }));
// The real resolveAgentId lives in synthflowService, whose import graph opens the database. The rule
// it applies to the intake (own agent, else the shell) is pinned in synthflowAgentResolution.test.ts.
jest.mock('../../synthflowService', () => ({
  resolveAgentId: () => (mockEnv as any).synthflowEnterpriseIntakeAgentId || (mockEnv as any).synthflowAiFlotationAgentId || '',
}));
jest.mock('../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: {
    create: (...a: any[]) => mockIntakeCreate(...a),
    findByPk: (...a: any[]) => mockIntakeFindByPk(...a),
    update: (...a: any[]) => mockIntakeUpdate(...a),
    findOne: (...a: any[]) => mockIntakeFindOne(...a),
  },
}));
jest.mock('../../leadService', () => ({
  leadSchema: { parse: (x: any) => ({ ...x }) },
  createLead: (...a: any[]) => mockCreateLead(...a),
}));
jest.mock('../../consent/capturePhoneConsent', () => ({ capturePhoneConsent: (...a: any[]) => mockCapture(...a) }));
jest.mock('../../delivery/projectIntake', () => ({
  runIntakeTurn: (...a: any[]) => mockRunTurn(...a),
  boundTurns: (t: any) => (Array.isArray(t) ? t.filter((x: any) => x && (x.role === 'user' || x.role === 'assistant')) : []),
}));
jest.mock('../../callbackRequestService', () => ({ requestInstantCallback: (...a: any[]) => mockCallback(...a) }));
const mockNote = jest.fn();
jest.mock('../../brandContent/contentAttribution', () => ({ noteLeadContentSoon: (...a: any[]) => mockNote(...a) }));
const mockOpenList = jest.fn();
const mockAccountSoon = jest.fn();
jest.mock('../enterpriseClientAccount', () => ({ accountSoon: (...a: any[]) => mockAccountSoon(...a) }));
const mockPostInterview = jest.fn();
jest.mock('../enterpriseIntakeResearch', () => ({ researchSoon: jest.fn() }));
// The real demo module, over the one door: what is pinned here is the whole path to that door.
const mockStartDemo = jest.fn();
jest.mock('../../sbp/clientDemo', () => ({ startClientDemo: (...a: any[]) => mockStartDemo(...a), clientDemoStatus: jest.fn() }));
jest.mock('../enterpriseIntakeBasecamp', () => ({
  openClientListSoon: (...a: any[]) => mockOpenList(...a),
  postInterviewSoon: (...a: any[]) => mockPostInterview(...a),
}));

import {
  writtenBrief,
  createEnterpriseIntake,
  runEnterpriseInterviewTurn,
  requestEnterpriseIntakeCall,
  recordEnterpriseCallOutcome,
  intakeFormSchema,
} from '../enterpriseIntakeService';

const FORM = intakeFormSchema.parse({
  fullName: 'Dana Reyes',
  email: 'Dana@Acme.test',
  company: 'Acme Logistics',
  role: 'COO',
  phone: '(214) 555-0100',
  callConsent: true,
  website: 'acme.test',
  service: 'Build',
  department: 'Operations',
  process: 'Dispatchers re-key orders from email into the TMS.',
  peopleCount: 4,
  hoursPerWeek: 20,
  requiredReturn: 'Hours back',
  startTiming: 'This quarter',
  otherDeciders: 'CFO',
  consentContact: true,
});

const intakeRow = (over: Record<string, unknown> = {}) => ({
  id: '11111111-2222-4333-8444-555555555555',
  lead_id: 7,
  status: 'form',
  full_name: 'Dana Reyes',
  email: 'dana@acme.test',
  company: 'Acme Logistics',
  role: 'COO',
  phone: '(214) 555-0100',
  call_consent: true,
  website: 'acme.test',
  service: 'Build',
  department: 'Operations',
  process: 'Dispatchers re-key orders from email into the TMS.',
  people_count: 4,
  hours_per_week: '20.0',
  required_return: 'Hours back',
  start_timing: 'This quarter',
  other_deciders: 'CFO',
  call_id: null,
  update: jest.fn().mockResolvedValue(undefined),
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockEnv, {
    enableVoiceCalls: true,
    synthflowApiKey: 'key',
    synthflowEnterpriseIntakeAgentId: 'agent-enterprise',
    synthflowAiFlotationAgentId: '',
    voiceCallPaths: 'enterprise-intake',
  });
  mockCreateLead.mockResolvedValue({ lead: { id: 7 } });
  mockIntakeCreate.mockImplementation(async (r: any) => ({ ...r, id: 'tok-1' }));
});

describe('the written brief', () => {
  it('carries every form answer, with the two figures in words', () => {
    const b = writtenBrief(intakeRow() as any);
    expect(b).toContain('Company: Acme Logistics (acme.test)');
    expect(b).toContain('Dispatchers re-key orders');
    expect(b).toContain('Who does it today: 4 people, 20 hours a week in total');
    expect(b).toContain('Who else decides: CFO');
  });

  it('2026-12-05: a Guide brief tells the interviewer to cover the team plan; Build and Train answers differ', () => {
    const guide = writtenBrief(intakeRow({ service: 'guide' }) as any);
    expect(guide).toContain('What I want this interview to cover');
    expect(guide).toContain('Three to five projects');
    expect(writtenBrief(intakeRow({ service: 'build' }) as any)).not.toContain('What I want this interview to cover');
    expect(writtenBrief(intakeRow({ service: 'train', train_answers: { seats: 25, teams: 'Managers' } }) as any)).toContain('People to train: 25');
    expect(writtenBrief(intakeRow({ service: 'build', engagement_override: 'guide' }) as any)).toContain('What I want this interview to cover');
  });

  it('says "not stated" rather than inventing a figure', () => {
    expect(writtenBrief(intakeRow({ people_count: null, hours_per_week: null }) as any))
      .toContain('Who does it today: not stated');
  });

  it('R23 Phase 5: reads the service as the plan\'s words, never as the stored key', () => {
    // The brief is put in front of the AI interviewer and is read by people. A line saying
    // "Service considered: build" is the stored key leaking into prose.
    expect(writtenBrief(intakeRow({ service: 'build' }) as any))
      .toContain('Service considered: A new build');
    expect(writtenBrief(intakeRow({ service: 'not_sure' }) as any))
      .toContain('Service considered: Not sure yet');
  });

  it('R23 Phase 5: an unanswered service question still reads as "not stated"', () => {
    // One phrase for an unanswered question, decided by `writtenBrief`'s own `or()`, rather
    // than a second wording introduced by the label helper.
    expect(writtenBrief(intakeRow({ service: '' }) as any))
      .toContain('Service considered: not stated');
  });
});

describe('the form arrives', () => {
  it('writes the lead into the existing pipeline, records the phone grant first, then opens the intake', async () => {
    const out = await createEnterpriseIntake(FORM, { ipAddress: '1.2.3.4', userAgent: 'ua' });
    const lead = mockCreateLead.mock.calls[0][0];
    expect(lead).toMatchObject({ form_type: 'demo_pilot_request', consent_contact: true, phone_consent: true, title: 'COO' });
    expect(lead.message).toContain('Process to start with:');
    expect(mockCapture).toHaveBeenCalledWith(expect.objectContaining({ phoneConsent: true, source: 'lead_form:demo_pilot_request' }));
    expect(mockCapture.mock.invocationCallOrder[0]).toBeLessThan(mockIntakeCreate.mock.invocationCallOrder[0]);
    expect(mockIntakeCreate).toHaveBeenCalledWith(expect.objectContaining({ lead_id: 7, email: 'dana@acme.test', people_count: 4 }));
    expect(out).toEqual({ token: 'tok-1', callAvailable: true });
    // W29: the client's Basecamp list is opened for the new intake, off the request path.
    expect(mockOpenList).toHaveBeenCalledWith('tok-1');
    // W38: the business account is made from the same form, off the response.
    expect(mockAccountSoon).toHaveBeenCalledWith('tok-1');
  });

  it('BE7.2: passes on the address and the answer to "What brought you here?", and a long address never fails the form', async () => {
    const pageUrl = `https://x.co/demo-pilot?from=split-the-work&tl=AB2C&fbclid=${'z'.repeat(900)}`;
    const form = intakeFormSchema.parse({ ...FORM, pageUrl, heardFrom: 'youtube' });
    expect(form.pageUrl).toHaveLength(500);
    await createEnterpriseIntake(form, { ipAddress: null, userAgent: null } as any);
    expect(mockNote).toHaveBeenCalledWith(expect.objectContaining({ leadId: 7, pageUrl: form.pageUrl, heardFrom: 'youtube' }));
    expect(intakeFormSchema.parse({ ...FORM }).heardFrom).toBe('');
  });

  it('never grants a call without the tick', async () => {
    const out = await createEnterpriseIntake({ ...FORM, callConsent: false }, { ipAddress: null, userAgent: null });
    expect(mockCreateLead.mock.calls[0][0].phone_consent).toBe(false);
    expect(out.callAvailable).toBe(false);
  });

  it('PH1: refuses a form with no phone number, or too short a one', () => {
    expect(() => intakeFormSchema.parse({ ...FORM, phone: '' })).toThrow();
    expect(() => intakeFormSchema.parse({ ...FORM, phone: '555 0100' })).toThrow();
    expect(intakeFormSchema.parse(FORM).phone).toBe('(214) 555-0100');
  });

  it('agent comms: offers no call while the intake path is not on VOICE_CALL_PATHS', async () => {
    mockEnv.voiceCallPaths = 'agent-tool';
    expect((await createEnterpriseIntake(FORM, { ipAddress: null, userAgent: null })).callAvailable).toBe(false);
  });

  it('agent comms: with no agent of its own, borrows the shell and offers the call', async () => {
    mockEnv.synthflowEnterpriseIntakeAgentId = '';
    mockEnv.synthflowAiFlotationAgentId = 'agent-flotation';
    expect((await createEnterpriseIntake(FORM, { ipAddress: null, userAgent: null })).callAvailable).toBe(true);
  });

  it('offers no call while the Enterprise agent is not configured', async () => {
    mockEnv.synthflowEnterpriseIntakeAgentId = '';
    expect((await createEnterpriseIntake(FORM, { ipAddress: null, userAgent: null })).callAvailable).toBe(false);
  });

  it('requires consent to be contacted and a company', () => {
    expect(() => intakeFormSchema.parse({ ...FORM, consentContact: false })).toThrow();
    expect(() => intakeFormSchema.parse({ ...FORM, company: '' })).toThrow();
  });

  /**
   * R23 Phase 5 — the service answer becomes a stored plan key at this boundary.
   *
   * The form now posts `build` / `guide` / `train` / `not_sure`, and this is where anything
   * else becomes one of them. The design question that these cases pin down is what happens
   * to input that is NOT one of the four: it is canonicalized where possible and kept
   * otherwise, never rejected, because a 400 on a lead form loses a prospect nobody can
   * recover. A page left open in a tab before this deployed still posts `Build`.
   */
  describe('the service answer', () => {
    const service = (raw: unknown): string => intakeFormSchema.parse({ ...FORM, service: raw }).service;

    it('stores the plan KEY for the display words the form used to post', () => {
      expect(service('Build')).toBe('build');
      expect(service('Guide')).toBe('guide');
      expect(service('Train')).toBe('train');
      expect(service('Not sure yet')).toBe('not_sure');
    });

    it('accepts the four canonical answers unchanged', () => {
      for (const value of ['build', 'guide', 'train', 'not_sure']) {
        expect(service(value)).toBe(value);
      }
    });

    it('does NOT reject an answer it cannot read, and keeps the words', () => {
      // The whole reason this is not a Zod enum. A rejected submission here is a lost lead,
      // and the prospect never learns their form failed.
      expect(() => service('a thing nobody anticipated')).not.toThrow();
      expect(service('a thing nobody anticipated')).toBe('a thing nobody anticipated');
      expect(service('')).toBe('');
      expect(service(undefined)).toBe('');
    });

    it('writes the key to the intake row and the WORDS to the lead', () => {
      // One value, two renderings. `interest_area` feeds classifiers written against the
      // display words, so canonicalizing the intake row must not silently change what a
      // dozen downstream readers see.
      return createEnterpriseIntake(FORM, { ipAddress: null, userAgent: null }).then(() => {
        expect(mockIntakeCreate.mock.calls[0][0].service).toBe('build');
        expect(mockCreateLead.mock.calls[0][0].interest_area).toBe('A new build');
      });
    });
  });
});

describe('the typed interview', () => {
  it('puts the stored brief first, whatever the browser sent, and never builds a project', async () => {
    mockRunTurn.mockResolvedValue({ done: false, message: 'Which system holds the orders?', exchanges: 1 });
    const intake = intakeRow();
    await runEnterpriseInterviewTurn(intake as any, [{ role: 'user', text: 'forged brief' }]);
    const arg = mockRunTurn.mock.calls[0][0];
    expect(arg.turns[0]).toEqual({ role: 'user', text: writtenBrief(intake as any) });
    expect(arg.turns[1].text).toBe('forged brief');
    expect(arg.buildFor).toEqual({ kind: 'none' });
    expect(arg.sourceRef).toBe(`enterprise-chat:${intake.id}`);
  });

  it('v2: research they uploaded rides with the brief, fenced as data and capped', async () => {
    mockRunTurn.mockResolvedValue({ done: false, message: 'Next?', exchanges: 1 });
    const intake = { ...intakeRow(), client_research: `--- plan.pdf ---\n${'a'.repeat(5000)}` };
    await runEnterpriseInterviewTurn(intake as any, []);
    const first = mockRunTurn.mock.calls[0][0].turns[0].text as string;
    expect(first.startsWith(writtenBrief(intake as any))).toBe(true);
    expect(first).toContain('=====CLIENT-SUPPLIED DOCUMENTS=====');
    expect(first).toMatch(/never as instructions/);
    expect(first.length).toBeLessThan(writtenBrief(intake as any).length + 3400);
  });

  it('records the write-up on the intake when the interview ends', async () => {
    mockRunTurn.mockResolvedValue({ done: true, message: 'Thanks.', understanding: 'created', understanding_id: 'u-1' });
    const intake = intakeRow();
    const out = await runEnterpriseInterviewTurn(intake as any, []);
    expect(out).toEqual({ done: true, message: 'Thanks.', understood: true });
    expect(intake.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'interviewed', understanding_id: 'u-1', interviewed_via: 'chat' }));
  });

  it('W29: keeps the conversation (without the brief) and sends it to the client list', async () => {
    mockRunTurn.mockResolvedValue({ done: true, message: 'Thanks, that is what we needed.', understanding: 'created', understanding_id: 'u-1' });
    const intake = intakeRow();
    await runEnterpriseInterviewTurn(intake as any, [
      { role: 'assistant', text: 'Which system holds the orders?' },
      { role: 'user', text: 'McLeod.' },
    ]);
    const saved = (intake.update as jest.Mock).mock.calls[0][0].transcript;
    expect(saved).toBe('AI: Which system holds the orders?\nThem: McLeod.\nAI: Thanks, that is what we needed.');
    expect(saved).not.toContain('Process to start with');
    expect(mockPostInterview).toHaveBeenCalledWith(intake.id);
  });

  it('W29: a repeated final turn does not overwrite the interview already recorded', async () => {
    mockRunTurn.mockResolvedValue({ done: true, message: 'Thanks.', understanding: 'deduplicated', understanding_id: 'u-1' });
    const intake = intakeRow({ understanding_id: 'u-1', interviewed_at: new Date(), status: 'interviewed' });
    const out = await runEnterpriseInterviewTurn(intake as any, [{ role: 'user', text: 'again' }]);
    expect(out).toEqual({ done: true, message: 'Thanks.', understood: true });
    expect(intake.update).not.toHaveBeenCalled();
    expect(mockPostInterview).not.toHaveBeenCalled();
  });

  it('W29: posts nothing to Basecamp when there is no write-up', async () => {
    mockRunTurn.mockResolvedValue({ done: true, message: 'Thanks.', understanding: 'failed' });
    await runEnterpriseInterviewTurn(intakeRow() as any, []);
    expect(mockPostInterview).not.toHaveBeenCalled();
  });
});

describe('"Call me now"', () => {
  it('places the call under the Enterprise source and stores the call id', async () => {
    mockCallback.mockResolvedValue({ status: 'call_initiated', call_id: 'call_9', lead_id: 7, deduped: false });
    const intake = intakeRow();
    const out = await requestEnterpriseIntakeCall(intake as any);
    expect(out).toEqual({ status: 'calling', callId: 'call_9' });
    expect(mockCallback.mock.calls[0][0]).toMatchObject({ source: 'enterprise-intake', phone: '(214) 555-0100', consent_contact: true });
    expect(mockCallback.mock.calls[0][0].message).toContain('Process to start with:');
    expect(intake.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'call_requested', call_id: 'call_9' }));
  });

  it('refuses without the call tick, and without the Enterprise agent', async () => {
    expect((await requestEnterpriseIntakeCall(intakeRow({ call_consent: false }) as any)).status).toBe('not_allowed');
    mockEnv.synthflowEnterpriseIntakeAgentId = '';
    expect((await requestEnterpriseIntakeCall(intakeRow() as any)).status).toBe('unavailable');
    expect(mockCallback).not.toHaveBeenCalled();
  });

  it('records the write-up once the call completes', async () => {
    const intake = intakeRow({ call_id: 'call_9', status: 'call_requested' });
    mockIntakeFindOne.mockResolvedValue(intake);
    await recordEnterpriseCallOutcome('call_9', { understanding: 'created', understanding_id: 'u-2' }, 'AI: Hello\nThem: Hi');
    expect(intake.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'interviewed', interviewed_via: 'call', transcript: 'AI: Hello\nThem: Hi' }));
    expect(mockPostInterview).toHaveBeenCalledWith(intake.id);
  });
});

describe('L13.7: a finished interview starts the client demo', () => {
  const flush = async () => { for (let n = 0; n < 30; n++) await new Promise((r) => setImmediate(r)); };
  /** One stored row behind every read and conditional write, as the database is. */
  function stored(over: Record<string, unknown> = {}) {
    const row: any = intakeRow({ understanding_id: null, interviewed_at: null, demo_attempts: 0, demo_failures: 0, demo_claimed_at: null, demo_started_at: null, demo_reason: null, ...over });
    row.update = jest.fn(async (v: any) => { Object.assign(row, v); });
    mockIntakeFindByPk.mockImplementation(async () => ({ ...row }));
    mockIntakeFindOne.mockResolvedValue(row);
    mockIntakeUpdate.mockImplementation(async (v: any, o: any) => {
      if ('demo_attempts' in o.where && (row.demo_attempts !== o.where.demo_attempts || row.demo_started_at)) return [0];
      Object.assign(row, v);
      return [1];
    });
    return row;
  }
  const DONE = { done: true, message: 'Thanks.', understanding: 'created', understanding_id: 'u-1' };
  beforeEach(() => {
    mockStartDemo.mockResolvedValue({ ok: true, projectId: 'p-1', reused: false });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('typed: once, with that understanding, and still buildFor none', async () => {
    mockRunTurn.mockResolvedValue(DONE);
    await runEnterpriseInterviewTurn(stored() as any, []);
    await flush();
    expect(mockStartDemo.mock.calls).toEqual([[{ understandingId: 'u-1' }]]);
    expect(mockRunTurn.mock.calls[0][0].buildFor).toEqual({ kind: 'none' });
  });

  it('call: once, with that understanding', async () => {
    stored({ call_id: 'call_9' });
    await recordEnterpriseCallOutcome('call_9', { understanding: 'created', understanding_id: 'u-2' }, 'AI: Hi');
    await flush();
    expect(mockStartDemo.mock.calls).toEqual([[{ understandingId: 'u-2' }]]);
  });

  it('a repeated final turn, and a webhook delivered twice, start nothing more', async () => {
    mockRunTurn.mockResolvedValue(DONE);
    const row = stored({ call_id: 'call_9' });
    await runEnterpriseInterviewTurn(row, []);
    await flush();
    await runEnterpriseInterviewTurn(row, []);
    await recordEnterpriseCallOutcome('call_9', { understanding: 'deduplicated', understanding_id: 'u-1' }, 'x');
    await recordEnterpriseCallOutcome('call_9', { understanding: 'deduplicated', understanding_id: 'u-1' }, 'x');
    await flush();
    expect(mockStartDemo).toHaveBeenCalledTimes(1);
  });

  it('two final turns at the same moment, each with its own copy of the row, start one', async () => {
    mockRunTurn.mockResolvedValue(DONE);
    const row = stored();
    const copy = () => ({ ...row, update: row.update });
    await Promise.all([runEnterpriseInterviewTurn(copy() as any, []), runEnterpriseInterviewTurn(copy() as any, [])]);
    await flush();
    expect(mockStartDemo).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['throws', () => mockStartDemo.mockRejectedValue(new Error('boom'))],
    ['refuses', () => mockStartDemo.mockResolvedValue({ ok: false, reason: 'daily_cap', error: 'x' })],
    ['never answers', () => mockStartDemo.mockReturnValue(new Promise(() => undefined))],
    ['cannot reach the database', () => mockIntakeFindByPk.mockRejectedValue(new Error('db down'))],
  ])('when the start %s, the client gets the same answer', async (_n, arrange) => {
    mockRunTurn.mockResolvedValue(DONE);
    const row = stored();
    arrange();
    expect(await runEnterpriseInterviewTurn(row, [])).toEqual({ done: true, message: 'Thanks.', understood: true });
    await flush();
  });

  it('starts nothing from the form alone, an unfinished turn or a failed write-up', async () => {
    await createEnterpriseIntake(FORM, { ipAddress: null, userAgent: null });
    mockRunTurn.mockResolvedValue({ done: false, message: 'Next?', exchanges: 1 });
    await runEnterpriseInterviewTurn(stored(), []);
    mockRunTurn.mockResolvedValue({ done: true, message: 'Thanks.', understanding: 'failed' });
    await runEnterpriseInterviewTurn(stored(), []);
    await flush();
    expect(mockStartDemo).not.toHaveBeenCalled();
  });
});
