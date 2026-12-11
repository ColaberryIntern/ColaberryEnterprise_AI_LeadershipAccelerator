/**
 * WC3.4 carry-forward 3 (CC-20261205-sch1): the staff roster SQL (sqlStaffNames) against a REAL Postgres. Only a staff
 * community member with a management role on an @colaberry.com email is staff; a non-staff member, an outside email and a
 * NULL mgmt_role must all stay out, because a name on this roster is what lets a Discord member show as a colleague.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts discordStaffRoster.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops tables. CI gives every
 * integration suite its own database (scripts/ci/runIntegrationSuites.js), so the minimal tables here collide with nothing.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[discordStaffRoster.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

describeIfDb('office staff roster against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let M: typeof import('../memberMap');
  const id = (n: number) => `7${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const [[{ d }]] = (await sequelize.query('SELECT current_database() AS d')) as [Array<{ d: string }>, unknown];
    if (/prod/i.test(d)) throw new Error(`Refusing to run against ${d}`);
    M = await import('../memberMap');
    await sequelize.query('CREATE TABLE IF NOT EXISTS enrollments (id uuid PRIMARY KEY, email text, full_name text, created_at timestamptz DEFAULT now())');
    await sequelize.query('CREATE TABLE IF NOT EXISTS community_members (id serial PRIMARY KEY, enrollment_id uuid, role text, mgmt_role text)');
    const people: Array<[number, string, string, string | null, string | null]> = [
      // [n, email, full_name, community role, mgmt_role]
      [1, 'Ali@Colaberry.com', 'Ali Muwwakkil', 'staff', 'owner'], // staff: in (email lower-cased)
      [2, 'farhat@colaberry.com', 'Farhat Beig', 'staff', 'manager'], // staff: in
      [3, 'student@colaberry.com', 'Stu Dent', 'member', 'manager'], // NOT a staff member: out
      [4, 'mentor@gmail.com', 'Gee Mail', 'staff', 'manager'], // NOT an @colaberry.com email: out
      [5, 'norole@colaberry.com', 'No Role', 'staff', null], // NULL mgmt_role: out
      [6, 'blank@colaberry.com', '   ', 'staff', 'manager'], // a blank name never reaches the matcher: out
      [7, 'evil@colaberry.com.attacker.test', 'Look Alike', 'staff', 'manager'], // ends elsewhere: out
      [8, 'nomember@colaberry.com', 'No Member', null, null], // no community member row at all: out
    ];
    for (const [n, email, name, role, mgmt] of people) {
      await sequelize.query('INSERT INTO enrollments (id, email, full_name) VALUES (:id, :email, :name)', { replacements: { id: id(n), email, name } });
      if (role) await sequelize.query('INSERT INTO community_members (enrollment_id, role, mgmt_role) VALUES (:id, :role, :mgmt)', { replacements: { id: id(n), role, mgmt } });
    }
  });
  afterAll(async () => {
    await sequelize.query('DROP TABLE IF EXISTS community_members, enrollments CASCADE');
    await sequelize.close();
  });

  it('only staff members with a management role on @colaberry.com are on the roster', async () => {
    const roster = (await M.sqlStaffNames()).sort((a, b) => a.email.localeCompare(b.email));
    expect(roster).toEqual([{ email: 'ali@colaberry.com', name: 'Ali Muwwakkil' }, { email: 'farhat@colaberry.com', name: 'Farhat Beig' }]);
  });

  it('and the resolver built on it never maps a member to someone left off', async () => {
    const roster = await M.sqlStaffNames();
    const r = M.resolveMembers([{ userId: 'u1', displayName: 'Stu Dent' }, { userId: 'u2', displayName: 'No Role' }, { userId: 'u3', displayName: 'Farhat Beig' }],
      new Map([['u4', 'mentor@gmail.com']]), roster);
    expect(r.get('u1')).toEqual({ email: null, via: null });
    expect(r.get('u2')).toEqual({ email: null, via: null });
    expect(r.get('u3')).toEqual({ email: 'farhat@colaberry.com', via: 'name' });
    expect(M.resolveMembers([{ userId: 'u4', displayName: 'x' }], new Map([['u4', 'mentor@gmail.com']]), roster).get('u4')).toEqual({ email: null, via: 'stale_override' });
  });
});
