import { INTERNSHIP_STATES } from '../../internship/internshipStateMachine';
import { AUDIENCES } from '../libraryTypes';
import type { LinkedPeople } from '../libraryPeople';
import {
  ALL_AUDIENCES, LIBRARY_GATES, countsAsIntern, createInternshipLookup, decideLibraryAccess, liveAudienceFilter, parseLibraryApprovers,
  parseLibraryGate, type InternshipLookup, type LibraryAccessInput, type LibraryGate, type LibraryRole,
} from '../libraryAccess';

/**
 * UNIT tests for who may use the Library and what they may see (LB2.3, CC-20261201-hn2n; spec 5.7 and 8; C8, C14; the
 * permission table). Each permission-table row gets its role, the gate at every value, and its audiences. Sharing, decisions,
 * downloads and pulls are later tasks (LB2.4, LB2.5, LB4.1, LB4.4); this file proves the placement those rows rest on.
 */

const ALI = 'ali@colaberry.com';
const KES = 'kes@colaberry.com';
const CLEAR: LinkedPeople = { clear: true, emails: ['x@y'], records: { enrollment: ['e1'], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } };
const UNCLEAR: LinkedPeople = { clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: '9' } };
const NO_APPS: InternshipLookup = { ok: true, states: [] };

const person = (over: Partial<LibraryAccessInput['identity']> = {}): LibraryAccessInput['identity'] =>
  ({ email: 'someone@colaberry.com', known: true, isApprover: false, sections: [], ...over });
const input = (over: Partial<LibraryAccessInput> = {}): LibraryAccessInput =>
  ({ identity: person(), libraryApprovers: [ALI], linked: CLEAR, internship: NO_APPS, gate: 'everyone', ...over });

const BOTH = ['employees', 'employees_and_interns'];
const INTERN = ['employees_and_interns'];

// One row per permission-table person: their input, the role, which gate values they pass, and what they then see.
const ROWS: Array<[string, LibraryAccessInput, LibraryRole, LibraryGate[], string[]]> = [
  ['Library approver (Ali)', input({ identity: person({ email: ALI, isApprover: true, sections: ['program'] }) }), 'libraryApprover', ['approvers', 'employees', 'everyone'], BOTH],
  ['Other board approver (Kes)', input({ identity: person({ email: KES, isApprover: true, sections: ['program'] }) }), 'boardApprover', ['approvers', 'employees', 'everyone'], BOTH],
  ['Employee', input({ identity: person({ sections: ['marketing'] }) }), 'employee', ['employees', 'everyone'], BOTH],
  ['Intern', input({ internship: { ok: true, states: ['active'] } }), 'intern', ['everyone'], INTERN],
  ['Intern with management access', input({ identity: person({ sections: ['marketing', 'program'] }), internship: { ok: true, states: ['active'] } }), 'intern', ['everyone'], INTERN],
  ['Unclear lookup', input({ identity: person({ sections: ['marketing'] }), linked: UNCLEAR }), 'intern', ['everyone'], INTERN],
  ['Failed internship lookup', input({ identity: person({ sections: ['marketing'] }), internship: { ok: false, sqlCode: '57014' } }), 'intern', ['everyone'], INTERN],
  ['Unknown email', input({ identity: person({ known: false }) }), 'unknown', [], []],
];

describe('the permission table: role, gate and what each person may see', () => {
  describe.each(ROWS)('%s', (_name, base, role, passes, sees) => {
    test.each(LIBRARY_GATES.map((g) => [g]))('gate %s', (gate) => {
      const out = decideLibraryAccess({ ...base, gate });
      expect(out.role).toBe(role);
      expect(out.canUse).toBe(passes.includes(gate));
      expect(out.audiences).toEqual(passes.includes(gate) ? sees : []);
    });
  });

  test('an intern, at any gate, never gets the employees-only audience', () => {
    for (const gate of LIBRARY_GATES) {
      expect(decideLibraryAccess(input({ gate, identity: person({ sections: ['program'] }), internship: { ok: true, states: ['completed'] } })).audiences).not.toContain('employees');
    }
  });

  test('approvers come first: a board approver with an internship application is still an approver, even when the lookup is unclear', () => {
    expect(decideLibraryAccess(input({ identity: person({ email: KES, isApprover: true }), internship: { ok: true, states: ['active'] }, linked: UNCLEAR })).role).toBe('boardApprover');
  });

  test('on BOARD_LIBRARY_APPROVERS but not on the board approver list is NOT a Library approver', () => {
    expect(decideLibraryAccess(input({ identity: person({ email: ALI, isApprover: false, sections: ['program'] }) })).role).toBe('employee');
  });

  test('a known person with no management sections on their sign-in email is an intern', () => {
    expect(decideLibraryAccess(input()).role).toBe('intern');
  });

  test('the reason for an unclear intern is reported, and a plain intern has none', () => {
    expect(decideLibraryAccess(input({ linked: UNCLEAR, identity: person({ sections: ['x'] }) })).unclear).toBe('linked_people');
    expect(decideLibraryAccess(input({ internship: { ok: false, sqlCode: 'x' }, identity: person({ sections: ['x'] }) })).unclear).toBe('internship_lookup');
    expect(decideLibraryAccess(input({ internship: { ok: true, states: ['active'] } })).unclear).toBeNull();
  });

  test('deciding twice gives the same answer and does not change its input', () => {
    const i = input({ identity: person({ sections: ['marketing'] }) });
    const copy = JSON.parse(JSON.stringify(i));
    expect(decideLibraryAccess(i)).toEqual(decideLibraryAccess(i));
    expect(i).toEqual(copy);
  });
});

describe('every internship state (C14)', () => {
  test.each(INTERNSHIP_STATES.map((s) => [s]))('a manager whose group has one application in %s', (state) => {
    const out = decideLibraryAccess(input({ identity: person({ sections: ['marketing'] }), internship: { ok: true, states: [state] } }));
    expect(out.role).toBe(state === 'started' ? 'employee' : 'intern');
  });

  test.each([['completed'], ['withdrawn'], ['removed'], ['rejected']])('a finished (%s) intern who still has management sections is an intern', (state) => {
    expect(decideLibraryAccess(input({ identity: person({ sections: ['marketing', 'program'] }), internship: { ok: true, states: [state] } })).role).toBe('intern');
  });

  test('several applications: one that is not `started` is enough', () => {
    expect(countsAsIntern(['started', 'started'])).toBe(false);
    expect(countsAsIntern(['started', 'withdrawn', 'started'])).toBe(true);
    expect(countsAsIntern([])).toBe(false);
  });

  test('an unknown state counts as an intern (cautious)', () => {
    expect(countsAsIntern(['something_new'])).toBe(true);
  });
});

describe('settings', () => {
  test.each([
    [undefined, 'approvers'], ['', 'approvers'], ['  ', 'approvers'], ['approvers', 'approvers'], ['employees', 'employees'], ['everyone', 'everyone'],
    [' Everyone ', 'everyone'], ['EMPLOYEES', 'employees'], ['employee', 'approvers'], ['everybody', 'approvers'], ['all', 'approvers'], ['interns', 'approvers'],
  ] as Array<[unknown, LibraryGate]>)('BOARD_LIBRARY_AUDIENCE %p means %s', (raw, gate) => {
    expect(parseLibraryGate(raw)).toBe(gate);
  });
  test('a non-string setting means approvers', () => { expect(parseLibraryGate(42)).toBe('approvers'); });

  test('BOARD_LIBRARY_APPROVERS: empty uses the fallback, values are trimmed and lower-cased, duplicates dropped', () => {
    expect(parseLibraryApprovers(undefined, [ALI])).toEqual([ALI]);
    expect(parseLibraryApprovers(' , ', [ALI])).toEqual([ALI]);
    expect(parseLibraryApprovers(' Kes@Colaberry.com , kes@colaberry.com', [ALI])).toEqual([KES]);
  });
});

describe('the database filter', () => {
  test('the access list is the libraryTypes list', () => { expect([...ALL_AUDIENCES].sort()).toEqual([...AUDIENCES].sort()); });
  test('it binds the audiences and requires the live, approved version', () => {
    const f = liveAudienceFilter(BOTH, { item: 'li', version: 'lv' });
    expect(f.sql).toBe("(lv.id = li.live_version_id AND lv.status = 'approved' AND lv.approved_audience IN (:libraryAudiences))");
    expect(f.replacements).toEqual({ libraryAudiences: BOTH });
  });
  test('no audiences, or only unknown ones, reads nothing', () => {
    expect(liveAudienceFilter([])).toEqual({ sql: '(FALSE)', replacements: {} });
    expect(liveAudienceFilter(["x') OR TRUE --"])).toEqual({ sql: '(FALSE)', replacements: {} });
  });
  test('an intern filter holds only the intern audience', () => {
    expect(liveAudienceFilter(INTERN).replacements).toEqual({ libraryAudiences: INTERN });
  });
  test('an alias that is not a plain name is refused', () => {
    expect(() => liveAudienceFilter(BOTH, { item: 'i; DROP TABLE x' })).toThrow();
  });
});

describe('the internship lookup', () => {
  test('reads the group enrollments once, lower-cased and de-duplicated, and returns every state', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const lookupStates = createInternshipLookup((async (sql: string, r: Record<string, unknown>) => { calls.push([sql, r]); return [{ state: 'started' }, { state: 'active' }]; }) as never);
    expect(await lookupStates(['E1', 'e1', ' '])).toEqual({ ok: true, states: ['started', 'active'] });
    expect(calls).toEqual([['SELECT state FROM internship_applications WHERE enrollment_id::text IN (:ids)', { ids: ['e1'] }]]);
  });
  test('no enrollments means no query and no applications', async () => {
    const q = jest.fn();
    expect(await createInternshipLookup(q as never)([])).toEqual({ ok: true, states: [] });
    expect(q).not.toHaveBeenCalled();
  });
  test('a failed query is not ok, with its SQL code, and never throws', async () => {
    const lookupStates = createInternshipLookup((async () => { throw Object.assign(new Error('timeout'), { parent: { code: '57014' } }); }) as never);
    expect(await lookupStates(['e1'])).toEqual({ ok: false, sqlCode: '57014' });
  });
});
