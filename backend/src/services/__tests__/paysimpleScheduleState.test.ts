import { readScheduleState, maySuspend } from '../paysimpleScheduleState';

describe('readScheduleState reads a status string', () => {
  it('reads Active', () => {
    const r = readScheduleState({ Id: 1, ScheduleStatus: 'Active' });
    expect(r.state).toBe('active');
    expect(r.evidence).toBe('ScheduleStatus="Active"');
    expect(maySuspend(r)).toBe(true);
  });

  it('reads Suspended, and refuses to act on it again', () => {
    const r = readScheduleState({ Id: 1, ScheduleStatus: 'Suspended' });
    expect(r.state).toBe('inactive');
    expect(maySuspend(r)).toBe(false);
  });

  it.each(['Paused', 'Canceled', 'Cancelled', 'Expired', 'Completed', 'Ended', 'Closed', 'Inactive'])(
    'treats %s as not drawing again',
    (status) => {
      expect(readScheduleState({ ScheduleStatus: status }).state).toBe('inactive');
    },
  );

  it('ignores casing and padding', () => {
    expect(readScheduleState({ Status: '  ACTIVE ' }).state).toBe('active');
    expect(readScheduleState({ Status: 'suspended' }).state).toBe('inactive');
  });

  it('prefers the most explicit field when several are present', () => {
    // ScheduleStatus wins over a boolean that disagrees with it.
    const r = readScheduleState({ ScheduleStatus: 'Suspended', IsActive: true });
    expect(r.state).toBe('inactive');
    expect(r.evidence).toContain('ScheduleStatus');
  });

  it('refuses to guess at a status string it does not know', () => {
    const r = readScheduleState({ ScheduleStatus: 'SomethingNew' });
    expect(r.state).toBe('unknown');
    expect(r.evidence).toContain('not a status this code knows');
    expect(maySuspend(r)).toBe(false);
  });

  it('skips an empty status and keeps looking', () => {
    const r = readScheduleState({ ScheduleStatus: '', IsActive: true });
    expect(r.state).toBe('active');
    expect(r.evidence).toBe('IsActive=true');
  });
});

describe('readScheduleState falls back to booleans', () => {
  it('reads IsActive both ways', () => {
    expect(readScheduleState({ IsActive: true }).state).toBe('active');
    expect(readScheduleState({ IsActive: false }).state).toBe('inactive');
  });

  it.each(['IsSuspended', 'Suspended', 'IsPaused', 'IsCanceled', 'IsCancelled'])(
    'reads %s=true as not drawing again',
    (field) => {
      expect(readScheduleState({ [field]: true }).state).toBe('inactive');
    },
  );

  it('lets a suspended flag override an active flag', () => {
    // Both set is contradictory; the safe reading is the one that does not suspend again.
    const r = readScheduleState({ IsActive: true, IsSuspended: true });
    expect(r.state).toBe('inactive');
  });

  it('does not read a false suspended flag as proof of life', () => {
    // IsSuspended=false alone says it is not suspended, which is not the same as active
    // and is not enough to act on. It falls through to the unknown case.
    const r = readScheduleState({ IsSuspended: false });
    expect(r.state).toBe('unknown');
  });
});

describe('readScheduleState and dates', () => {
  it('treats a past EndDate as finished', () => {
    const r = readScheduleState({ Id: 1, EndDate: '2020-01-01T00:00:00Z' });
    expect(r.state).toBe('inactive');
    expect(r.evidence).toContain('has passed');
  });

  it('does not treat a future EndDate as proof it is active', () => {
    // A suspended schedule can still carry a future end date, so this must stay unknown.
    const r = readScheduleState({ Id: 1, EndDate: '2099-01-01T00:00:00Z' });
    expect(r.state).toBe('unknown');
    expect(maySuspend(r)).toBe(false);
  });

  it('ignores an unreadable EndDate', () => {
    expect(readScheduleState({ EndDate: 'whenever' }).state).toBe('unknown');
    expect(readScheduleState({ EndDate: '' }).state).toBe('unknown');
  });
});

describe('readScheduleState fails safe', () => {
  it('reports unknown and lists the fields it saw', () => {
    const r = readScheduleState({ Id: 7, CustomerId: 9, PaymentAmount: 250 });
    expect(r.state).toBe('unknown');
    expect(r.evidence).toContain('Id');
    expect(r.evidence).toContain('PaymentAmount');
    expect(maySuspend(r)).toBe(false);
  });

  it('never throws on a shape it was not built for', () => {
    for (const bad of [null, undefined, 0, '', 'a string', [], NaN, true]) {
      expect(() => readScheduleState(bad)).not.toThrow();
      expect(readScheduleState(bad).state).not.toBe('active');
    }
  });

  it('treats an empty object as unknown, not active', () => {
    const r = readScheduleState({});
    expect(r.state).toBe('unknown');
    expect(maySuspend(r)).toBe(false);
  });

  it('is the only gate: nothing but a positive active reading opens it', () => {
    expect(maySuspend({ state: 'active', evidence: 'x' })).toBe(true);
    expect(maySuspend({ state: 'inactive', evidence: 'x' })).toBe(false);
    expect(maySuspend({ state: 'unknown', evidence: 'x' })).toBe(false);
  });

  it('gives the same answer every time for the same input', () => {
    const raw = { ScheduleStatus: 'Active', Id: 3 };
    expect(readScheduleState(raw)).toEqual(readScheduleState(raw));
  });
});
