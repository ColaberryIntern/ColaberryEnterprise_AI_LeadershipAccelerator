/**
 * INTEGRATION TEST (LB2.1, CC-20261201-hn2n): the Shared Library tables on a REAL Postgres. Requires DATABASE_URL; the CI
 * integration tier (scripts/ci/runIntegrationSuites.js) gives this file its own empty database.
 *
 * What it proves, all against the real database:
 *   - startup creates every table, index, CHECK rule and trigger, and a second startup changes nothing;
 *   - Library readiness passes on the real catalog (not a mock), and fails when ANY named index, CHECK rule or trigger is
 *     removed, disabled or replaced with a weaker one, or a table is missing, while the board itself stays ready (C17);
 *   - a submitted version's envelope, sha256, check result and submitter cannot change, through the service or by direct
 *     SQL, and an approved audience cannot change once set (C8, C9);
 *   - a forced error halfway through a save leaves nothing behind; idempotency, names that differ only by case, and two
 *     submissions at the same moment behave as spec section 7 says; events are append-only.
 *
 * Patterns from ensureMediaLibrarySchema.integration.test.ts: `export {}` keeps this a module; every probe that is expected
 * to fail runs on its own (never inside a shared transaction); errors are matched by constraint or trigger NAME, read from
 * the driver error, so a failure for an unrelated reason can never pass; afterAll closes the connection.
 * Never point this at production: it creates, breaks and repairs the Library tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[ensureLibrarySchema.integration] SKIPPED: no DATABASE_URL. These prove the Library tables against a real Postgres; without one they are not evidence.');
}

const mockBoardReady: boolean[] = [];
jest.mock('../../routes/boardRoutes', () => ({ setBoardReady: (v: boolean) => mockBoardReady.push(v) }));

describeIfDb('Shared Library tables on a real Postgres (requires DATABASE_URL)', () => {
  jest.setTimeout(120000);
  let sequelize: any;
  let schema: typeof import('../ensureLibrarySchema');
  let boot: typeof import('../../boot/libraryBoot');
  let startBoard: () => Promise<void>;
  let store: typeof import('../../services/library/libraryStore');

  const q = (sql: string, replacements?: Record<string, unknown>) => sequelize.query(sql, replacements ? { replacements } : {});
  const rows = async (sql: string, replacements?: Record<string, unknown>) => (await q(sql, replacements))[0] as any[];
  /** '' when the statement was accepted, otherwise every bit of the driver's error text (constraint names included). */
  async function attempt(sql: string, replacements?: Record<string, unknown>): Promise<string> {
    try { await q(sql, replacements); return ''; } catch (err: any) {
      return [err?.message, err?.parent?.message, err?.original?.message, err?.parent?.constraint, err?.original?.constraint].filter(Boolean).join(' | ') || 'threw with no message';
    }
  }
  const CHECK = { blocked: false, findings: [] };
  const share = (name: string, text = 'Do it.', type: 'skill' | 'prompt' = 'prompt') => ({ type, name, fields: { description: 'd', promptText: text }, files: [] });
  let n = 0;
  const key = () => `test-key-${Date.now()}-${n++}`;
  const snapshot = async () => JSON.stringify(await schema.readLibraryCatalog());
  const readiness = () => schema.libraryReadiness();

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    schema = await import('../ensureLibrarySchema');
    boot = await import('../../boot/libraryBoot');
    ({ startBoard } = await import('../../boot/boardBoot'));
    store = await import('../../services/library/libraryStore');
  });
  afterAll(async () => { await sequelize.close(); });

  test('startup creates every Library table and object, readiness passes on the real catalog, and a second startup changes nothing', async () => {
    mockBoardReady.length = 0;
    await startBoard();
    expect(mockBoardReady).toEqual([true]);
    expect(boot.libraryProblemsNow()).toEqual([]);
    expect(boot.libraryReady()).toBe(true);
    const before = await snapshot();
    await startBoard();
    expect(await snapshot()).toBe(before);
    expect(boot.libraryReady()).toBe(true);
    const cat = await schema.readLibraryCatalog();
    expect(cat.tables.sort()).toEqual([...schema.LIBRARY_TABLES].sort());
    expect(cat.indexes.length + cat.checks.length + cat.fks.length + cat.triggers.length).toBe(schema.LIBRARY_OBJECTS.length);
  });

  // Each break, and how to put it back. After every break: Library readiness is false and names the object, the board's
  // own startup still reports the board ready, and after the repair readiness is true again.
  const breaks: Array<[string, string[], string[]]> = [
    ['library_items_owner_name', ['DROP INDEX library_items_owner_name'], []],
    ['library_items_owner_name', ['DROP INDEX library_items_owner_name', 'CREATE INDEX library_items_owner_name ON library_items (owner_email, type, lower(name))'], ['DROP INDEX library_items_owner_name']],
    ['library_items_listed_name', ['DROP INDEX library_items_listed_name', 'CREATE UNIQUE INDEX library_items_listed_name ON library_items (type, lower(name))'], ['DROP INDEX library_items_listed_name']],
    ['library_versions_item_number', ['DROP INDEX library_versions_item_number', 'CREATE UNIQUE INDEX library_versions_item_number ON library_versions (item_id)'], ['DROP INDEX library_versions_item_number']],
    ['library_versions_submitter_key', ['DROP INDEX library_versions_submitter_key', 'CREATE UNIQUE INDEX library_versions_submitter_key ON library_versions (idempotency_key)'], ['DROP INDEX library_versions_submitter_key']],
    ['library_versions_item', ['DROP INDEX library_versions_item'], []],
    ['library_grants_person_version_device', ['DROP INDEX library_grants_person_version_device', 'CREATE INDEX library_grants_person_version_device ON library_grants (person_email, version_id, device_id)'], ['DROP INDEX library_grants_person_version_device']],
    ['library_installs_person_item_device', ['DROP INDEX library_installs_person_item_device', 'CREATE UNIQUE INDEX library_installs_person_item_device ON library_installs (person_email, item_id)'], ['DROP INDEX library_installs_person_item_device']],
    ['library_events_change_number', ['DROP INDEX library_events_change_number', 'CREATE UNIQUE INDEX library_events_change_number ON library_events (person_email, item_id, device_id, change_number)'], ['DROP INDEX library_events_change_number']],
    ['library_events_change_id', ['DROP INDEX library_events_change_id'], []],
    ['library_events_item', ['DROP INDEX library_events_item', 'CREATE INDEX library_events_item ON library_events (item_id)'], ['DROP INDEX library_events_item']],
    ['library_items_type_check', ['ALTER TABLE library_items DROP CONSTRAINT library_items_type_check', "ALTER TABLE library_items ADD CONSTRAINT library_items_type_check CHECK (type IN ('skill', 'prompt', 'agent'))"],
      ['ALTER TABLE library_items DROP CONSTRAINT library_items_type_check', "ALTER TABLE library_items ADD CONSTRAINT library_items_type_check CHECK (type IN ('skill', 'prompt'))"]],
    ['library_versions_number_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_number_check', 'ALTER TABLE library_versions ADD CONSTRAINT library_versions_number_check CHECK (version_number >= 0)'],
      ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_number_check', 'ALTER TABLE library_versions ADD CONSTRAINT library_versions_number_check CHECK (version_number > 0)']],
    ['library_versions_sha256_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_sha256_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_sha256_check CHECK (sha256 ~* '^[0-9a-f]{64}$')"],
      ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_sha256_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$')"]],
    ['library_versions_status_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_status_check'],
      ["ALTER TABLE library_versions ADD CONSTRAINT library_versions_status_check CHECK (status IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled'))"]],
    ['library_versions_audience_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_audience_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_audience_check CHECK (approved_audience IN ('employees', 'employees_and_interns', 'everyone'))"],
      ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_audience_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_audience_check CHECK (approved_audience IN ('employees', 'employees_and_interns'))"]],
    ['library_versions_envelope_hash_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_envelope_hash_check'],
      ["ALTER TABLE library_versions ADD CONSTRAINT library_versions_envelope_hash_check CHECK (sha256 = encode(sha256(convert_to(envelope, 'UTF8')), 'hex'))"]],
    ['library_installs_change_check', ['ALTER TABLE library_installs DROP CONSTRAINT library_installs_change_check', 'ALTER TABLE library_installs ADD CONSTRAINT library_installs_change_check CHECK (last_change_number >= -1)'],
      ['ALTER TABLE library_installs DROP CONSTRAINT library_installs_change_check', 'ALTER TABLE library_installs ADD CONSTRAINT library_installs_change_check CHECK (last_change_number >= 0)']],
    ['library_events_kind_check', ['ALTER TABLE library_events DROP CONSTRAINT library_events_kind_check'],
      ["ALTER TABLE library_events ADD CONSTRAINT library_events_kind_check CHECK (kind IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change'))"]],
    ['library_versions_guard', ['ALTER TABLE library_versions DISABLE TRIGGER library_versions_guard'], ['ALTER TABLE library_versions ENABLE TRIGGER library_versions_guard']],
    ['library_versions_guard', ['CREATE OR REPLACE FUNCTION library_versions_guard_fn() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NEW; END $fn$'], []],
    ['library_versions_guard', ['DROP TRIGGER library_versions_guard ON library_versions'], []],
    ['library_events_guard', ['DROP TRIGGER library_events_guard ON library_events', 'CREATE TRIGGER library_events_guard BEFORE UPDATE ON library_events FOR EACH ROW EXECUTE FUNCTION library_events_guard_fn()'],
      ['DROP TRIGGER library_events_guard ON library_events']],
    ['library_events_guard', ['ALTER TABLE library_events DISABLE TRIGGER library_events_guard'], ['ALTER TABLE library_events ENABLE TRIGGER library_events_guard']],
    ['library_grants', ['DROP TABLE library_grants'], []],
    // Attempt 2: a guard that fires only during replication, a rule weakened by letter case, a foreign key, a NOT NULL, a truncate guard.
    ['library_versions_guard', ['ALTER TABLE library_versions ENABLE REPLICA TRIGGER library_versions_guard'], ['ALTER TABLE library_versions ENABLE TRIGGER library_versions_guard']],
    ['library_events_guard', ['ALTER TABLE library_events ENABLE REPLICA TRIGGER library_events_guard'], ['ALTER TABLE library_events ENABLE TRIGGER library_events_guard']],
    ['library_versions_sha256_check', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_sha256_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_sha256_check CHECK (sha256 ~ '^[0-9A-f]{64}$')"],
      ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_sha256_check', "ALTER TABLE library_versions ADD CONSTRAINT library_versions_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$')"]],
    ['library_events_kind_check', ['ALTER TABLE library_events DROP CONSTRAINT library_events_kind_check', "ALTER TABLE library_events ADD CONSTRAINT library_events_kind_check CHECK (kind IN ('SUBMITTED', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change'))"],
      ['ALTER TABLE library_events DROP CONSTRAINT library_events_kind_check', "ALTER TABLE library_events ADD CONSTRAINT library_events_kind_check CHECK (kind IN ('submitted', 'approved', 'sent_back', 'rejected', 'withdrawn', 'pulled', 'install_change'))"]],
    ['library_versions.envelope', ['ALTER TABLE library_versions ALTER COLUMN envelope DROP NOT NULL'], ['ALTER TABLE library_versions ALTER COLUMN envelope SET NOT NULL']],
    ['library_versions_item_fk', ['ALTER TABLE library_versions DROP CONSTRAINT library_versions_item_fk'], ['ALTER TABLE library_versions ADD CONSTRAINT library_versions_item_fk FOREIGN KEY (item_id) REFERENCES library_items(id)']],
    ['library_installs_version_fk', ['ALTER TABLE library_installs DROP CONSTRAINT library_installs_version_fk', 'ALTER TABLE library_installs ADD CONSTRAINT library_installs_version_fk FOREIGN KEY (version_id) REFERENCES library_items(id)'],
      ['ALTER TABLE library_installs DROP CONSTRAINT library_installs_version_fk', 'ALTER TABLE library_installs ADD CONSTRAINT library_installs_version_fk FOREIGN KEY (version_id) REFERENCES library_versions(id)']],
    ['library_events_no_truncate', ['DROP TRIGGER library_events_no_truncate ON library_events'], []],
    ['library_versions_no_truncate', ['ALTER TABLE library_versions DISABLE TRIGGER library_versions_no_truncate'], ['ALTER TABLE library_versions ENABLE TRIGGER library_versions_no_truncate']],
    // After the attempt-2 pass: every remaining named object is broken at least once (the items truncate guard, both
    // shared function bodies, the last two foreign keys).
    ['library_items_no_truncate', ['ALTER TABLE library_items DISABLE TRIGGER library_items_no_truncate'], ['ALTER TABLE library_items ENABLE TRIGGER library_items_no_truncate']],
    ['library_items_no_truncate', ['CREATE OR REPLACE FUNCTION library_no_truncate_fn() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NULL; END $fn$'], []],
    ['library_events_guard', ['CREATE OR REPLACE FUNCTION library_events_guard_fn() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RETURN NEW; END $fn$'], []],
    ['library_grants_version_fk', ['ALTER TABLE library_grants DROP CONSTRAINT library_grants_version_fk'], ['ALTER TABLE library_grants ADD CONSTRAINT library_grants_version_fk FOREIGN KEY (version_id) REFERENCES library_versions(id)']],
    ['library_installs_item_fk', ['ALTER TABLE library_installs DROP CONSTRAINT library_installs_item_fk'], ['ALTER TABLE library_installs ADD CONSTRAINT library_installs_item_fk FOREIGN KEY (item_id) REFERENCES library_items(id)']],
  ];
  test.each(breaks.map((b, i) => [i, ...b]))('break %i (%s): Library readiness fails and names it, the board stays ready, and the repair restores it', async (_i, name, doBreak, repair) => {
    for (const sql of doBreak as string[]) await q(sql);
    const r = await readiness();
    expect(r.ready).toBe(false);
    expect(r.problems.join(' | ')).toContain(name as string);
    mockBoardReady.length = 0;
    await startBoard(); // the board's own startup is unaffected by any Library break
    expect(mockBoardReady).toEqual([true]);
    // With no repair listed, startup puts the object back itself (a missing index, trigger, table or function body); a
    // weakened object keeps its name, so startup leaves it, and the Library stays not ready until it is repaired.
    expect(boot.libraryReady()).toBe(!(repair as string[]).length);
    for (const sql of repair as string[]) await q(sql);
    await startBoard();
    expect(boot.libraryProblemsNow()).toEqual([]);
  });

  test('happy path: version 1, then version 2 of the same prompt; a name that differs only by case is the same item', async () => {
    const owner = 'owner1@example.test';
    const a = await store.submitShare({ submitterEmail: owner, idempotencyKey: key(), share: share('Weekly update'), checkResult: CHECK });
    const b = await store.submitShare({ submitterEmail: owner, idempotencyKey: key(), share: share('WEEKLY UPDATE', 'Do it shorter.'), checkResult: CHECK });
    expect(b.itemId).toBe(a.itemId);
    expect(b.versionId).not.toBe(a.versionId);
    expect([a.status, b.status, a.replayed, b.replayed]).toEqual(['submitted', 'submitted', false, false]);
    const versions = await store.versionsOf(a.itemId);
    expect(versions.map((v) => v.id)).toEqual([a.versionId, b.versionId]);
    const events = await rows("SELECT kind FROM library_events WHERE item_id = :id ORDER BY created_at", { id: a.itemId });
    expect(events.map((e) => e.kind)).toEqual(['submitted', 'submitted']);
    // Another owner may use the same name: names are unique per owner until an item is listed.
    const other = await store.submitShare({ submitterEmail: 'owner2@example.test', idempotencyKey: key(), share: share('Weekly update'), checkResult: CHECK });
    expect(other.itemId).not.toBe(a.itemId);
  });

  test('idempotency: the same key and content returns the first result; the same key with different content is 409 and saves nothing', async () => {
    const owner = 'idem@example.test', k = key();
    const first = await store.submitShare({ submitterEmail: owner, idempotencyKey: k, share: share('Idem'), checkResult: CHECK });
    const again = await store.submitShare({ submitterEmail: owner, idempotencyKey: k, share: share('Idem'), checkResult: CHECK });
    expect(again).toEqual({ ...first, replayed: true });
    await expect(store.submitShare({ submitterEmail: owner, idempotencyKey: k, share: share('Idem', 'Different'), checkResult: CHECK }))
      .rejects.toMatchObject({ name: 'LibraryConflict', errorClass: 'IdempotencyConflict' });
    expect((await rows('SELECT count(*)::int AS n FROM library_versions WHERE submitter_email = :o', { o: owner }))[0].n).toBe(1);
  });

  test('two submissions with one key at the same moment save one version, and both get its result', async () => {
    const owner = 'race@example.test', k = key();
    const both = await Promise.all([0, 1].map(() => store.submitShare({ submitterEmail: owner, idempotencyKey: k, share: share('Race'), checkResult: CHECK })));
    expect(both[0].versionId).toBe(both[1].versionId);
    expect(both.filter((r) => r.replayed).length).toBe(1);
    expect((await rows('SELECT count(*)::int AS n FROM library_versions WHERE submitter_email = :o', { o: owner }))[0].n).toBe(1);
  });

  test.each(['item', 'version', 'event'])('a forced error after the %s step leaves nothing behind', async (at) => {
    const owner = `fail-${at}@example.test`;
    await expect(store.submitShare({ submitterEmail: owner, idempotencyKey: key(), share: share('Fails'), checkResult: CHECK },
      { step: (s) => { if (s === at) throw new Error('forced'); } })).rejects.toThrow('forced');
    expect((await rows('SELECT count(*)::int AS n FROM library_items WHERE owner_email = :o', { o: owner }))[0].n).toBe(0);
    expect((await rows('SELECT count(*)::int AS n FROM library_versions WHERE submitter_email = :o', { o: owner }))[0].n).toBe(0);
    expect((await rows('SELECT count(*)::int AS n FROM library_events WHERE actor_email = :o', { o: owner }))[0].n).toBe(0);
  });

  test('a submitted version\'s content, hash, check result and submitter cannot change, through the service or by direct SQL', async () => {
    const owner = 'fixed@example.test';
    const v = await store.submitShare({ submitterEmail: owner, idempotencyKey: key(), share: share('Fixed'), checkResult: CHECK });
    const original = await store.getVersion(v.versionId);
    // The service has no way to change it (only submit and read), and a resubmission with the same key is refused (above).
    expect(Object.keys(store).sort()).toEqual(['getVersion', 'submitShare', 'versionsOf']);
    for (const [col, val] of [['envelope', '{"x":1}'], ['sha256', 'a'.repeat(64)], ['check_result', '{"blocked":true,"findings":[]}'], ['submitter_email', 'other@example.test'], ['idempotency_key', 'another-key-1']]) {
      const cast = col === 'check_result' ? 'CAST(:val AS jsonb)' : ':val';
      expect(await attempt(`UPDATE library_versions SET ${col} = ${cast} WHERE id = :id`, { val, id: v.versionId })).toContain('library_versions_fixed');
    }
    expect(await store.getVersion(v.versionId)).toEqual(original);
    // The stored sha256 must be the sha256 of the stored envelope: a row that lies is refused on insert.
    expect(await attempt(`INSERT INTO library_versions (item_id, envelope, sha256, check_result, submitter_email, idempotency_key)
      VALUES (:item, 'text', :sha, '{}'::jsonb, :o, 'liar-key-0001')`, { item: v.itemId, sha: 'b'.repeat(64), o: owner })).toContain('library_versions_envelope_hash_check');
    // A version is never deleted, and the Library's tables are never truncated.
    expect(await attempt('DELETE FROM library_versions WHERE id = :id', { id: v.versionId })).toContain('library_versions_fixed');
    for (const t of ['library_items', 'library_versions', 'library_events']) expect(await attempt(`TRUNCATE ${t} CASCADE`)).toContain('library_no_truncate');
    expect(await store.getVersion(v.versionId)).toEqual(original);
    // Status fields may change (decisions are LB2.5): the trigger guards content only.
    expect(await attempt("UPDATE library_versions SET status = 'sent_back' WHERE id = :id", { id: v.versionId })).toBe('');
  });

  test('an approved audience cannot change once set, even by direct SQL (C8)', async () => {
    const v = await store.submitShare({ submitterEmail: 'aud@example.test', idempotencyKey: key(), share: share('Audience'), checkResult: CHECK });
    expect(await attempt("UPDATE library_versions SET approved_audience = 'employees', status = 'approved' WHERE id = :id", { id: v.versionId })).toBe('');
    expect(await attempt("UPDATE library_versions SET approved_audience = 'employees_and_interns' WHERE id = :id", { id: v.versionId })).toContain('library_versions_audience_fixed');
    expect(await attempt('UPDATE library_versions SET approved_audience = NULL WHERE id = :id', { id: v.versionId })).toContain('library_versions_audience_fixed');
    expect(await attempt("UPDATE library_versions SET approved_audience = 'everyone' WHERE approved_audience IS NULL AND id = :id", { id: v.versionId })).toBe(''); // matches no row
    const fresh = await store.submitShare({ submitterEmail: 'aud@example.test', idempotencyKey: key(), share: share('Audience 2'), checkResult: CHECK });
    expect(await attempt("UPDATE library_versions SET approved_audience = 'everyone' WHERE id = :id", { id: fresh.versionId })).toContain('library_versions_audience_check');
  });

  test('events are append-only; grants, installs and install changes are unique as C2, C12 and D11 say; listed names are unique', async () => {
    const v = await store.submitShare({ submitterEmail: 'uniq@example.test', idempotencyKey: key(), share: share('Uniq'), checkResult: CHECK });
    expect(await attempt('UPDATE library_events SET detail = \'{}\'::jsonb WHERE item_id = :id', { id: v.itemId })).toContain('library_events_append_only');
    expect(await attempt('DELETE FROM library_events WHERE item_id = :id', { id: v.itemId })).toContain('library_events_append_only');
    const grant = "INSERT INTO library_grants (person_email, version_id, device_id) VALUES ('p@example.test', :v, 'dev-1')";
    expect(await attempt(grant, { v: v.versionId })).toBe('');
    expect(await attempt(grant, { v: v.versionId })).toContain('library_grants_person_version_device');
    const install = "INSERT INTO library_installs (person_email, item_id, device_id, version_id) VALUES ('p@example.test', :i, 'dev-1', :v)";
    expect(await attempt(install, { i: v.itemId, v: v.versionId })).toBe('');
    expect(await attempt(install, { i: v.itemId, v: v.versionId })).toContain('library_installs_person_item_device');
    expect(await attempt("INSERT INTO library_installs (person_email, item_id, device_id) VALUES ('p@example.test', :i, 'dev-2')", { i: v.itemId })).toBe(''); // another device
    const change = (num: number, id: string) => attempt(`INSERT INTO library_events (kind, item_id, person_email, device_id, change_id, change_number) VALUES ('install_change', :i, 'p@example.test', 'dev-1', :c, :n)`, { i: v.itemId, c: id, n: num });
    expect(await change(1, '11111111-1111-4111-8111-111111111111')).toBe('');
    expect(await change(1, '22222222-2222-4222-8222-222222222222')).toContain('library_events_change_number');
    expect(await change(2, '11111111-1111-4111-8111-111111111111')).toContain('library_events_change_id');
    // Two listed items of one type may not share a name, ignoring case.
    const w = await store.submitShare({ submitterEmail: 'uniq2@example.test', idempotencyKey: key(), share: share('UNIQ'), checkResult: CHECK });
    expect(await attempt('UPDATE library_items SET live_version_id = :v WHERE id = :i', { v: v.versionId, i: v.itemId })).toBe('');
    expect(await attempt('UPDATE library_items SET live_version_id = :v WHERE id = :i', { v: w.versionId, i: w.itemId })).toContain('library_items_listed_name');
  });
});
