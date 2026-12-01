import { NAMES_SQL, requesterNames } from '../boardPeople';

/** The requester's name on the approver's queue and the request tracker (CC-20261130-u0st). */
describe('requesterNames', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => { warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => warn.mockRestore());

  it('asks once for each person, whatever the case, and finds them in any case', async () => {
    const q = jest.fn(async () => [{ email: 'bea@x.com', name: '  Bea   Builder ' }]);
    const nameOf = await requesterNames(['Bea@X.com', ' bea@x.com ', 'gus@x.com'], q);
    expect(q).toHaveBeenCalledTimes(1); expect(q).toHaveBeenCalledWith(['bea@x.com', 'gus@x.com']);
    expect(nameOf('BEA@x.com')).toBe('Bea Builder'); expect(nameOf('gus@x.com')).toBeUndefined();
  });
  it('keeps the first name returned for a person (enrollment, then admin login, then platform identity) and skips blanks', async () => {
    const nameOf = await requesterNames(['a@x.com'], async () => [{ email: 'a@x.com', name: ' ' }, { email: 'A@x.com', name: 'First' }, { email: 'a@x.com', name: 'Second' }]);
    expect(nameOf('a@x.com')).toBe('First');
    expect(NAMES_SQL.indexOf('FROM enrollments')).toBeLessThan(NAMES_SQL.indexOf('FROM admin_users'));
    expect(NAMES_SQL.indexOf('FROM admin_users')).toBeLessThan(NAMES_SQL.indexOf('FROM platform_identities'));
    expect(NAMES_SQL).toContain('ORDER BY rank'); expect(NAMES_SQL).not.toMatch(/ANY\s*\(/i);
  });
  it('with no email to look up, runs no query (an empty IN list is a SQL error)', async () => {
    const q = jest.fn();
    expect((await requesterNames([null, undefined, '', 'om-b'], q))('om-b')).toBeUndefined();
    expect(q).not.toHaveBeenCalled();
  });
  it('a failed lookup is logged without any email and gives no names instead of throwing', async () => {
    const nameOf = await requesterNames(['secret@x.com'], async () => { throw new TypeError('secret@x.com failed'); });
    expect(nameOf('secret@x.com')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('board_requester_names_failed'); expect(warn.mock.calls[0][0]).toContain('TypeError');
    expect(warn.mock.calls[0][0]).not.toContain('secret@x.com');
  });
});
