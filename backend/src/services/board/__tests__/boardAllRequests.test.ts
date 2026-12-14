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
  it('Update & resubmit (2026-12-02): sent back -> intern; the requester writes after the decision -> you; the team answers again -> intern', () => {
    expect(stageOf('submitted', 'send_back', false, false)).toBe('intern');
    expect(stageOf('submitted', 'send_back', false, true)).toBe('you');
    expect(stageOf('submitted', 'send_back', true, true)).toBe('intern');
  });
  it('decided requests are unaffected by a message after the decision', () => {
    expect(stageOf('approved', 'approve_to_build', false, true)).toBe('build');
    expect(stageOf('approved', 'assign_existing_tool', false, true)).toBe('closed');
    expect(stageOf('declined', 'deny', false, true)).toBe('closed');
  });
  it('the row flag drives toAllRequest the same way', () => {
    const row = { id: 'r1', kind: 'tool', title: 't', domain_key: 'd', status: 'submitted', requested_by_identity: 'v', requested_at: null,
      updated_at: null, last_verb: 'send_back', team_wrote_last: false };
    expect(toAllRequest(row).stage).toBe('intern');
    expect(toAllRequest({ ...row, requester_after_decision: true }).stage).toBe('you');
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

describe('owner on an approved change request (CC-20261212-knae)', () => {
  const base = { id: 'c9', kind: 'change', title: 'Add task one', domain_key: 'sales', status: 'approved', requested_by_identity: 'vee@x.com',
    requested_at: '2026-12-07T15:46:58Z', updated_at: '2026-12-08T11:59:23Z', last_verb: null, approved_by_identity: 'ali@colaberry.com' };

  it('owner is the approver; the due day is 3 working days (Central) after the sync assigned them', () => {
    // Friday 11 Dec, 18:00 Central -> Wednesday 16 Dec.
    expect(toAllRequest({ ...base, owner_assigned_at: '2026-12-12T00:00:00Z' })).toMatchObject({ owner: 'ali@colaberry.com', ownerDueOn: '2026-12-16' });
  });
  it('before the sync has assigned anyone: the owner is known, the due day is not yet', () => {
    expect(toAllRequest({ ...base, owner_assigned_at: null })).toMatchObject({ owner: 'ali@colaberry.com', ownerDueOn: null });
  });
  it('no owner on a tool, a submitted or declined request, or a request with no approver', () => {
    for (const r of [{ ...base, kind: 'tool' }, { ...base, status: 'submitted', approved_by_identity: null }, { ...base, status: 'declined' }, { ...base, approved_by_identity: null }]) {
      const out = toAllRequest(r);
      expect(out.owner).toBeUndefined();
      expect(out.ownerDueOn).toBeUndefined();
    }
  });
});

describe('a finished owned request (CC-20261212-knae follow-up)', () => {
  const base = { id: 'c9', kind: 'change', title: 'x', domain_key: 'platform', status: 'approved', requested_by_identity: 'q@x.com',
    requested_at: '2026-11-30T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', last_verb: null, approved_by_identity: 'kes@colaberry.com',
    owner_assigned_at: '2026-12-13T22:37:00Z' };
  it('once the to-do is finished: no owner, no due date, ticketDone', () => {
    const out = toAllRequest({ ...base, owner_closed: true });
    expect(out.ticketDone).toBe(true);
    expect(out.owner).toBeUndefined();
    expect(out.ownerDueOn).toBeUndefined();
  });
  it('still open: owner and due date as before, no ticketDone', () => {
    const out = toAllRequest({ ...base, owner_closed: false });
    expect(out).toMatchObject({ owner: 'kes@colaberry.com', ownerDueOn: '2026-12-17' }); // Sunday assignment -> Thu
    expect(out.ticketDone).toBeUndefined();
  });
});
