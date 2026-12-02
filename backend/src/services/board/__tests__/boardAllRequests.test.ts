import { stageOf, toAllRequest } from '../boardAllRequests';

/** CC-20261201-4x3a: the stage each intern request is shown under at the top of Work. Pure logic; the read goes through the queue route. */
describe('stageOf', () => {
  it('a submitted request is the approver\'s, unless it was sent back, which makes it the intern\'s', () => {
    expect(stageOf('submitted', null)).toBe('you');
    expect(stageOf('submitted', 'send_back')).toBe('intern');
  });
  it('a pending request where the team wrote last is the intern\'s (how a change request is sent back); their reply hands it back', () => {
    expect(stageOf('submitted', null, true)).toBe('intern');
    expect(stageOf('submitted', null, false)).toBe('you');
    // A decided request is not reopened by a message: the decision decides its stage.
    expect(stageOf('approved', 'approve_to_build', true)).toBe('build');
    expect(stageOf('declined', null, true)).toBe('closed');
  });
  it('approved to build is "build next"; approved by pointing at an existing tool is closed (nothing to build)', () => {
    expect(stageOf('approved', 'approve_to_build')).toBe('build');
    expect(stageOf('approved', null)).toBe('build'); // an approved CHANGE request: the change is still the team's to make
    expect(stageOf('approved', 'assign_existing_tool')).toBe('closed');
  });
  it('declined, denied and withdrawn are closed; an unknown status is never shown as waiting on anyone', () => {
    for (const s of ['declined', 'denied', 'withdrawn', 'something_new']) expect(stageOf(s, null)).toBe('closed');
  });
});

describe('toAllRequest', () => {
  it('maps a row into the board shape, dates as ISO, and is the same twice', () => {
    const row = { id: 'r1', kind: 'tool', title: 'Read CRM', domain_key: 'sales', status: 'submitted', requested_by_identity: 'v@x.com',
      requested_at: new Date('2026-12-01T10:00:00Z'), updated_at: '2026-12-01T11:00:00Z', last_verb: 'send_back' };
    const out = toAllRequest(row);
    expect(out).toEqual({ kind: 'tool', id: 'r1', title: 'Read CRM', from: 'v@x.com', context: 'agent domain sales', status: 'submitted',
      stage: 'intern', requestedAt: '2026-12-01T10:00:00.000Z', changedAt: '2026-12-01T11:00:00.000Z' });
    expect(toAllRequest(row)).toEqual(out);
  });
  it('a kind other than tool is a change request; missing dates stay null', () => {
    expect(toAllRequest({ id: 'c', kind: 'weird', title: 't', domain_key: 'd', status: 'declined', requested_by_identity: 'a',
      requested_at: null, updated_at: null, last_verb: null })).toMatchObject({ kind: 'change', stage: 'closed', requestedAt: null, changedAt: null });
  });
});
