import { draftPrefill, missingFields, peopleFromSize } from '../intakeDraftPrefill';
import { draftCompany } from '../draftCompany';
import {
  createDraftAtClaim, promoteDraft, MAX_PROMOTE_ATTEMPTS, STALE_CLAIM_MINUTES, type DraftDeps, type DraftRow, type DraftStore,
} from '../intakeDraft';

/**
 * SC9.1 (R5_DESIGN_NOTE.md D4) unit tier: the prefill mapping, the completeness rule (the schema's own issues), the
 * draft made once at the claim, and the claim-first promotion. The store here copies the Postgres claim rule (not
 * promoted, fewer than 3 attempts, unclaimed or claimed over 10 minutes ago); the real UPDATE runs in
 * intakeDraft.integration.test.ts.
 */
const PERSON = { fullName: ' Dana Reyes ', email: 'Dana@Example.com', company: 'Reyes Builders' };
const CARD = {
  answer_text: 'Our estimators retype every bid by hand.',
  profile: { industry_id: 'construction', size: 'about 40 people', place: 'Plano', problems: [], custom_problem: null },
  selected_key: 'construction.faster_estimates',
  inputs: { perWeek: 12, minutesEach: 45, hourlyRate: 60, recovery: 0.5 },
  lead_id: 77,
};
const COMPLETE = { fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', phone: '214-555-0100', process: 'Estimates', consentContact: true };

describe('draftPrefill', () => {
  it('maps the card under intakeFormSchema names: words as process, the four numbers as hours, size as people', () => {
    expect(draftPrefill(CARD, PERSON)).toEqual({
      fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders',
      process: 'Our estimators retype every bid by hand.', hoursPerWeek: 9, peopleCount: 40,
    });
  });

  it('process falls back to the opportunity they opened, then their own problem', () => {
    expect(draftPrefill({ ...CARD, answer_text: '  ' }, PERSON).process).toBe('Faster estimates');
    const own = { ...CARD, answer_text: null, selected_key: null, profile: { ...CARD.profile, custom_problem: 'Invoices pile up' } };
    expect(draftPrefill(own, PERSON).process).toBe('Invoices pile up');
  });

  it('never prefills phone or consent, and leaves out what the schema has no field for', () => {
    const a = draftPrefill(CARD, PERSON);
    expect(a).not.toHaveProperty('phone');
    expect(a).not.toHaveProperty('consentContact');
    expect(Object.keys(a)).not.toEqual(expect.arrayContaining(['industry', 'hourlyRate', 'recovery', 'place']));
  });

  it('boundaries: no card gives only the person; a malformed profile or inputs is skipped; process capped at 5000', () => {
    expect(draftPrefill(null, PERSON)).toEqual({ fullName: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders' });
    const junk = draftPrefill({ answer_text: 'x'.repeat(6000), profile: { size: 7 }, selected_key: 'no.such', inputs: { perWeek: 0 } }, PERSON);
    expect(junk).not.toHaveProperty('hoursPerWeek');
    expect(junk).not.toHaveProperty('peopleCount');
    expect((junk.process as string).length).toBe(5000);
  });

  it('hours keep one decimal: 5 a week at 20 minutes each is 1.7, not 2', () => {
    expect(draftPrefill({ ...CARD, inputs: { ...CARD.inputs, perWeek: 5, minutesEach: 20 } }, PERSON).hoursPerWeek).toBe(1.7);
  });

  it.each([
    ['40 people', 40], ['about 1,200 staff', 1200], ['just me', null], ['0 people', null], ['200000 people', null], [null, null],
  ])('peopleFromSize(%p) is %p', (size, n) => { expect(peopleFromSize(size as string | null)).toBe(n); });
});

describe('draftCompany (prod-verify-R5-1 item 6: a card signup\'s company reached the account blank)', () => {
  it('the account row\'s own company wins when it has one', () => {
    expect(draftCompany('Reyes Builders', { name: 'Other Co', has_real_name: true })).toBe('Reyes Builders');
  });
  it('a blank account company takes the managed organization\'s real name (the company typed at signup)', () => {
    expect(draftCompany('', { name: 'Live Check', has_real_name: true })).toBe('Live Check');
    expect(draftCompany('   ', { name: '  Live Check  ', has_real_name: true })).toBe('Live Check');
  });
  it('an organization named only after the person is not a company: the field stays blank for them to fill', () => {
    expect(draftCompany('', { name: 'Connect Test', has_real_name: false })).toBe('');
  });
  it('no account company and no organization: blank, and missingFields still asks for it', () => {
    expect(draftCompany(null, null)).toBe('');
    expect(draftCompany(undefined, null)).toBe('');
    expect(missingFields({ company: draftCompany('', null) })).toContain('company');
  });
  it('the same inputs give the same company every time (pure)', () => {
    const org = { name: 'Live Check', has_real_name: true };
    expect(draftCompany('', org)).toBe(draftCompany('', org));
  });
});

describe('missingFields (the schema is the rule)', () => {
  it('a prefilled draft is missing exactly phone and consent, in schema order', () => {
    expect(missingFields(draftPrefill(CARD, PERSON))).toEqual(['phone', 'consentContact']);
  });
  it('an empty draft lists every required field; a complete one lists none', () => {
    expect(missingFields({})).toEqual(['fullName', 'email', 'company', 'phone', 'process', 'consentContact']);
    expect(missingFields(COMPLETE)).toEqual([]);
  });
});

function memoryStore(seed: Partial<DraftRow>[] = []) {
  const now = { t: Date.parse('2027-02-03T15:00:00Z') };
  const rows = new Map<string, DraftRow>();
  let n = 0;
  const put = (r: Partial<DraftRow>) => {
    n += 1;
    const row: DraftRow = { id: `d-${n}`, enrollment_id: `e-${n}`, org_id: null, lead_id: null, answers: {}, source_session_id: null,
      promoted_intake_id: null, promoting_at: null, promote_attempts: 0, ...r };
    rows.set(row.id, row);
    return row;
  };
  seed.forEach(put);
  const store: DraftStore = {
    async insertOnce(r) {
      if ([...rows.values()].some((x) => x.enrollment_id === r.enrollment_id)) return false;
      put({ ...r });
      return true;
    },
    async find(id) { const r = rows.get(id); return r ? { ...r } : null; },
    async claim(id) {
      const r = rows.get(id);
      const stale = now.t - STALE_CLAIM_MINUTES * 60_000;
      if (!r || r.promoted_intake_id || r.promote_attempts >= MAX_PROMOTE_ATTEMPTS || (r.promoting_at && r.promoting_at.getTime() >= stale)) return false;
      r.promoting_at = new Date(now.t); r.promote_attempts += 1;
      return true;
    },
    async release(id) { const r = rows.get(id); if (r && !r.promoted_intake_id) r.promoting_at = null; },
    async record(id, intakeId) { const r = rows.get(id)!; r.promoted_intake_id = intakeId; r.promoting_at = null; },
  };
  return { store, rows, now };
}

function deps(store: DraftStore, over: Partial<DraftDeps> = {}): DraftDeps & { createIntake: jest.Mock } {
  return {
    store,
    loadCard: jest.fn(async () => CARD),
    loadPerson: jest.fn(async () => PERSON),
    orgIdFor: jest.fn(async () => 'org-1'),
    accountHasIntake: jest.fn(async () => false),
    existingIntakeFor: jest.fn(async () => null),
    createIntake: jest.fn(async () => 'intake-1'),
    ...over,
  } as DraftDeps & { createIntake: jest.Mock };
}

let logs: jest.SpyInstance[];
beforeEach(() => { logs = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => logs.forEach((s) => s.mockRestore()));
const events = () => logs.flatMap((s) => s.mock.calls.map((c) => JSON.parse(String(c[0]))));
const INPUT = { sessionId: 's-1', enrollmentId: 'e-dana', correlationId: 'corr-sc91-0001' };

describe('createDraftAtClaim', () => {
  it('one draft per account: created, then exists; prefilled, with org, lead and visit', async () => {
    const m = memoryStore();
    const d = deps(m.store);
    expect(await createDraftAtClaim(INPUT, d)).toBe('created');
    expect(await createDraftAtClaim(INPUT, d)).toBe('exists');
    expect(m.rows.size).toBe(1);
    expect([...m.rows.values()][0]).toMatchObject({ enrollment_id: 'e-dana', org_id: 'org-1', lead_id: 77, source_session_id: 's-1',
      answers: { email: 'dana@example.com', process: CARD.answer_text, hoursPerWeek: 9, peopleCount: 40 } });
    expect(events().filter((e) => e.event === 'synapse_connect_draft_created').map((e) => e.correlation_id)).toEqual(['corr-sc91-0001', 'corr-sc91-0001']);
  });

  it('an account or email that already has an intake gets no draft', async () => {
    const m = memoryStore();
    const d = deps(m.store, { accountHasIntake: jest.fn(async () => true) });
    expect(await createDraftAtClaim(INPUT, d)).toBe('has_intake');
    expect(m.rows.size).toBe(0);
    expect(d.accountHasIntake).toHaveBeenCalledWith('org-1', 'dana@example.com');
  });

  it('a missing visit still makes a draft from the person alone; an unknown enrollment makes none', async () => {
    const m = memoryStore();
    expect(await createDraftAtClaim(INPUT, deps(m.store, { loadCard: jest.fn(async () => null) }))).toBe('created');
    expect([...m.rows.values()][0]).toMatchObject({ lead_id: null, source_session_id: null });
    expect(await createDraftAtClaim({ ...INPUT, enrollmentId: 'e-x' }, deps(m.store, { loadPerson: jest.fn(async () => null) }))).toBe('no_person');
  });

  it('a draft creates nothing else: no intake create, no lookup of an existing intake', async () => {
    const d = deps(memoryStore().store);
    await createDraftAtClaim(INPUT, d);
    expect(d.createIntake).not.toHaveBeenCalled();
    expect(d.existingIntakeFor).not.toHaveBeenCalled();
  });
});

describe('promoteDraft (claim first)', () => {
  it('a complete draft promotes once; again answers already_promoted with the same intake', async () => {
    const m = memoryStore([{ answers: COMPLETE, lead_id: 77 }]);
    const d = deps(m.store);
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'promoted', intakeId: 'intake-1' });
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'already_promoted', intakeId: 'intake-1' });
    expect(d.createIntake).toHaveBeenCalledTimes(1);
    expect(d.createIntake).toHaveBeenCalledWith(COMPLETE);
    expect(m.rows.get('d-1')).toMatchObject({ promoted_intake_id: 'intake-1', promoting_at: null, promote_attempts: 1 });
  });

  it('an incomplete draft is not claimed and says what is missing', async () => {
    const m = memoryStore([{ answers: { ...COMPLETE, phone: '' } }]);
    const d = deps(m.store);
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'incomplete', missing: ['phone'] });
    expect(m.rows.get('d-1')!.promote_attempts).toBe(0);
    expect(d.createIntake).not.toHaveBeenCalled();
  });

  it('two simultaneous promotions: one create, the other in_progress', async () => {
    const m = memoryStore([{ answers: COMPLETE }]);
    let finish: (v: string) => void = () => undefined;
    const d = deps(m.store, { createIntake: jest.fn(() => new Promise<string>((r) => { finish = r; })) });
    const first = promoteDraft('d-1', 'c', d);
    await new Promise((r) => setImmediate(r));
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'in_progress' });
    finish('intake-1');
    expect(await first).toEqual({ outcome: 'promoted', intakeId: 'intake-1' });
    expect(d.createIntake).toHaveBeenCalledTimes(1);
  });

  it('an intake already there for the lead or email is linked, nothing created', async () => {
    const m = memoryStore([{ answers: COMPLETE, lead_id: 77 }]);
    const d = deps(m.store, { existingIntakeFor: jest.fn(async () => 'intake-earlier') });
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'linked', intakeId: 'intake-earlier' });
    expect(d.existingIntakeFor).toHaveBeenCalledWith(77, 'dana@example.com');
    expect(d.createIntake).not.toHaveBeenCalled();
  });

  it('a create error releases the claim and logs its class; the next attempt succeeds', async () => {
    const m = memoryStore([{ answers: COMPLETE }]);
    const createIntake = jest.fn().mockRejectedValueOnce(Object.assign(new Error('bc down'), { name: 'UpstreamUnavailable' })).mockResolvedValueOnce('intake-2');
    const d = deps(m.store, { createIntake });
    expect(await promoteDraft('d-1', 'corr-fail', d)).toEqual({ outcome: 'failed' });
    expect(m.rows.get('d-1')).toMatchObject({ promoting_at: null, promoted_intake_id: null, promote_attempts: 1 });
    expect(events().find((e) => e.event === 'synapse_connect_draft_promote_failed')).toMatchObject({ level: 'warn', error_class: 'UpstreamUnavailable', correlation_id: 'corr-fail' });
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'promoted', intakeId: 'intake-2' });
  });

  it('a timeout keeps the claim: an attempt inside 10 minutes is refused, a stale one may retake it and links the late intake', async () => {
    const m = memoryStore([{ answers: COMPLETE }]);
    const d = deps(m.store, { createIntake: jest.fn(() => new Promise<string>(() => undefined)), timeoutMs: 5 });
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'timeout' });
    expect(m.rows.get('d-1')!.promoting_at).not.toBeNull();
    m.now.t += (STALE_CLAIM_MINUTES - 1) * 60_000;
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'in_progress' });
    m.now.t += 2 * 60_000;
    const late = deps(m.store, { existingIntakeFor: jest.fn(async () => 'intake-late') });
    expect(await promoteDraft('d-1', 'c', late)).toEqual({ outcome: 'linked', intakeId: 'intake-late' });
  });

  it('after 3 failed attempts promotion stops, with an error line for manual triage', async () => {
    const m = memoryStore([{ answers: COMPLETE }]);
    const d = deps(m.store, { createIntake: jest.fn(async () => { throw new Error('nope'); }) });
    for (let i = 0; i < MAX_PROMOTE_ATTEMPTS; i += 1) expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'failed' });
    expect(events().filter((e) => e.event === 'synapse_connect_draft_promote_failed').map((e) => e.level)).toEqual(['warn', 'warn', 'error']);
    expect(await promoteDraft('d-1', 'c', d)).toEqual({ outcome: 'capped' });
    expect(events().find((e) => e.event === 'synapse_connect_draft_promote_capped')).toMatchObject({ level: 'error', error_class: 'PromoteAttemptsExhausted' });
    expect(d.createIntake).toHaveBeenCalledTimes(MAX_PROMOTE_ATTEMPTS);
  });

  it('an unknown draft is not_found', async () => {
    expect(await promoteDraft('d-404', 'c', deps(memoryStore().store))).toEqual({ outcome: 'not_found' });
  });
});
