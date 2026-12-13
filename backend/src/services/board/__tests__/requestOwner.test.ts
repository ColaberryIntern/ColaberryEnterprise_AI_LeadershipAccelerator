import { addWorkdays, centralDay, dayLabel, needsOwner, ownerContext, ownerDueOn } from '../requestOwner';

/** CC-20261212-knae: the one rule for who owns an approved change request and when it is due. */
describe('requestOwner', () => {
  it('counts working days in Central time, skipping weekends', () => {
    expect(centralDay(new Date('2026-12-12T03:00:00Z'))).toBe('2026-12-11'); // still Friday evening in Chicago
    expect(addWorkdays('2026-12-11', 3)).toBe('2026-12-16');                   // Fri + 3 -> Wed
    expect(addWorkdays('2026-12-12', 3)).toBe('2026-12-17');                   // Sat counts from Mon -> Thu
    expect(addWorkdays('2026-12-14', 0)).toBe('2026-12-14');
    expect(ownerDueOn(new Date('2026-12-14T15:00:00Z'))).toBe('2026-12-17');   // Mon -> Thu
  });
  it('labels a day for people, and says "assigning" before the sync has run', () => {
    expect(dayLabel('2026-12-16')).toBe('Wed 16 Dec');
    expect(ownerContext('Ali Muwwakkil', '2026-12-16')).toBe('owner Ali Muwwakkil · due Wed 16 Dec');
    expect(ownerContext('Kes', null)).toBe('owner Kes · assigning');
  });
  it('only an approved CHANGE request with a recorded approver gets an owner', () => {
    expect(needsOwner('change', 'approved', 'ali@colaberry.com')).toBe(true);
    expect(needsOwner('tool', 'approved', 'ali@colaberry.com')).toBe(false);
    expect(needsOwner('change', 'submitted', 'ali@colaberry.com')).toBe(false);
    expect(needsOwner('change', 'approved', '  ')).toBe(false);
    expect(needsOwner('change', 'approved', null)).toBe(false);
  });
});
