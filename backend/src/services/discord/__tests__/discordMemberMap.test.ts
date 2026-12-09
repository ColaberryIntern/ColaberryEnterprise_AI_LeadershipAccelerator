import { memoryMemberMapStore, nameKey, resolveMembers, type StaffName } from '../memberMap';

/** WC3.2 (CC-20261205-sch1): which staff member a Discord member is. Rules in memberMap.ts's header. */
const STAFF: StaffName[] = [
  { email: 'ali@colaberry.com', name: 'Ali Muwwakkil' },
  { email: 'farhat@colaberry.com', name: 'Farhat Beig' },
  { email: 'sam.a@colaberry.com', name: 'Sam Lee' },
  { email: 'sam.b@colaberry.com', name: 'sam  lee' },
];
const U1 = '100000000000000001', U2 = '100000000000000002', U3 = '100000000000000003';
const one = (displayName: string, overrides = new Map<string, string>(), userId = U1) => resolveMembers([{ userId, displayName }], overrides, STAFF).get(userId);

describe('resolveMembers', () => {
  it('a unique name matches, whatever the case and spacing', () => {
    expect(one('  farhat   BEIG ')).toEqual({ email: 'farhat@colaberry.com', via: 'name' });
  });
  it('an override beats a name match', () => {
    expect(one('Farhat Beig', new Map([[U1, 'Ali@Colaberry.com']]))).toEqual({ email: 'ali@colaberry.com', via: 'override' });
  });
  it('two staff with the same display name: neither is chosen', () => {
    expect(one('Sam Lee')).toEqual({ email: null, via: null });
  });
  it('no match: unmapped (shown by Discord name)', () => {
    expect(one('gamer_42')).toEqual({ email: null, via: null });
    expect(one('')).toEqual({ email: null, via: null });
  });
  it('an override settles a same-name pair', () => {
    expect(one('Sam Lee', new Map([[U1, 'sam.b@colaberry.com']]))).toEqual({ email: 'sam.b@colaberry.com', via: 'override' });
  });
  it('an email the owner gave to one account is not handed to a second account by its nickname', () => {
    const r = resolveMembers([{ userId: U1, displayName: 'someone' }, { userId: U2, displayName: 'Ali Muwwakkil' }, { userId: U3, displayName: 'Farhat Beig' }],
      new Map([[U1, 'ali@colaberry.com']]), STAFF);
    expect(r.get(U1)).toEqual({ email: 'ali@colaberry.com', via: 'override' });
    expect(r.get(U2)).toEqual({ email: null, via: null });
    expect(r.get(U3)).toEqual({ email: 'farhat@colaberry.com', via: 'name' });
  });
  it('a staff member with a blank name never matches a blank display name', () => {
    expect(resolveMembers([{ userId: U1, displayName: '  ' }], new Map(), [{ email: 'x@colaberry.com', name: ' ' }]).get(U1)).toEqual({ email: null, via: null });
  });
  it('the same staff email listed twice under one name is still one person', () => {
    expect(resolveMembers([{ userId: U1, displayName: 'Ali Muwwakkil' }], new Map(), [...STAFF, { email: 'ALI@colaberry.com', name: 'Ali Muwwakkil' }]).get(U1))
      .toEqual({ email: 'ali@colaberry.com', via: 'name' });
  });
  it('empty inputs: an empty answer', () => {
    expect(resolveMembers([], new Map(), STAFF).size).toBe(0);
    expect(one('Ali Muwwakkil', new Map(), U1)).toEqual({ email: 'ali@colaberry.com', via: 'name' });
    expect(resolveMembers([{ userId: U1, displayName: 'Ali Muwwakkil' }], new Map(), []).get(U1)).toEqual({ email: null, via: null });
  });
  it('nameKey folds full-width letters (NFKC)', () => {
    expect(nameKey('Ａｌｉ')).toBe('ali');
  });
});

describe('memoryMemberMapStore', () => {
  it('the same mapping twice is one row; a clear of a missing row is false', async () => {
    const s = memoryMemberMapStore();
    const t = new Date(Date.UTC(2026, 11, 8));
    await s.set(U1, 'Ali@colaberry.com', 'ali@colaberry.com', t);
    await s.set(U1, 'ali@colaberry.com', 'ali@colaberry.com', t);
    expect(s.rows().size).toBe(1);
    expect(await s.overrides()).toEqual(new Map([[U1, 'ali@colaberry.com']]));
    expect(await s.clear(U1)).toBe(true);
    expect(await s.clear(U1)).toBe(false);
  });
});
