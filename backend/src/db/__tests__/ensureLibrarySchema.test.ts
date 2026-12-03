jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
import {
  LIBRARY_OBJECTS, LIBRARY_TABLES, REQUIRED, libraryStatements, ensureLibrarySchema, normalizeDef, bodyHash, libraryProblems, libraryReadiness,
  readLibraryCatalog, VERSION_GUARD_BODY, EVENTS_GUARD_BODY, NO_TRUNCATE_BODY, type CatalogRows,
} from '../ensureLibrarySchema';

// LB2.1 (C17, D5): the Library schema's statements and its readiness check, without a database. The real-Postgres proof
// is ensureLibrarySchema.integration.test.ts; this file pins the parts a database run would only show indirectly.

/** How Postgres 16 prints each object (pg_get_indexdef / pg_get_constraintdef / pg_get_triggerdef). */
const PG: Record<string, string> = {
  library_items_owner_name: 'CREATE UNIQUE INDEX library_items_owner_name ON public.library_items USING btree (owner_email, type, lower((name)::text))',
  library_items_listed_name: 'CREATE UNIQUE INDEX library_items_listed_name ON public.library_items USING btree (type, lower((name)::text)) WHERE (live_version_id IS NOT NULL)',
  library_versions_item_number: 'CREATE UNIQUE INDEX library_versions_item_number ON public.library_versions USING btree (item_id, version_number)',
  library_versions_submitter_key: 'CREATE UNIQUE INDEX library_versions_submitter_key ON public.library_versions USING btree (submitter_email, idempotency_key)',
  library_versions_item: 'CREATE INDEX library_versions_item ON public.library_versions USING btree (item_id, created_at)',
  library_grants_person_version_device: 'CREATE UNIQUE INDEX library_grants_person_version_device ON public.library_grants USING btree (person_email, version_id, device_id)',
  library_installs_person_item_device: 'CREATE UNIQUE INDEX library_installs_person_item_device ON public.library_installs USING btree (person_email, item_id, device_id)',
  library_events_change_number: "CREATE UNIQUE INDEX library_events_change_number ON public.library_events USING btree (person_email, item_id, device_id, change_number) WHERE ((kind)::text = 'install_change'::text)",
  library_events_change_id: "CREATE UNIQUE INDEX library_events_change_id ON public.library_events USING btree (person_email, item_id, device_id, change_id) WHERE ((kind)::text = 'install_change'::text)",
  library_events_item: 'CREATE INDEX library_events_item ON public.library_events USING btree (item_id, created_at)',
  library_items_type_check: "CHECK (((type)::text = ANY ((ARRAY['skill'::character varying, 'prompt'::character varying])::text[])))",
  library_versions_number_check: 'CHECK ((version_number > 0))',
  library_versions_sha256_check: "CHECK (((sha256)::text ~ '^[0-9a-f]{64}$'::text))",
  library_versions_status_check: "CHECK (((status)::text = ANY ((ARRAY['submitted'::character varying, 'approved'::character varying, 'sent_back'::character varying, 'rejected'::character varying, 'withdrawn'::character varying, 'pulled'::character varying])::text[])))",
  library_versions_audience_check: "CHECK (((approved_audience)::text = ANY ((ARRAY['employees'::character varying, 'employees_and_interns'::character varying])::text[])))",
  library_versions_envelope_hash_check: "CHECK (((sha256)::text = encode(sha256(convert_to(envelope, 'UTF8'::name)), 'hex'::text)))",
  library_installs_change_check: 'CHECK ((last_change_number >= 0))',
  library_events_kind_check: "CHECK (((kind)::text = ANY ((ARRAY['submitted'::character varying, 'approved'::character varying, 'sent_back'::character varying, 'rejected'::character varying, 'withdrawn'::character varying, 'pulled'::character varying, 'install_change'::character varying])::text[])))",
  library_versions_item_fk: 'FOREIGN KEY (item_id) REFERENCES library_items(id)',
  library_grants_version_fk: 'FOREIGN KEY (version_id) REFERENCES library_versions(id)',
  library_installs_item_fk: 'FOREIGN KEY (item_id) REFERENCES library_items(id)',
  library_installs_version_fk: 'FOREIGN KEY (version_id) REFERENCES library_versions(id)',
  library_versions_guard: 'CREATE TRIGGER library_versions_guard BEFORE DELETE OR UPDATE ON public.library_versions FOR EACH ROW EXECUTE FUNCTION library_versions_guard_fn()',
  library_events_guard: 'CREATE TRIGGER library_events_guard BEFORE DELETE OR UPDATE ON public.library_events FOR EACH ROW EXECUTE FUNCTION library_events_guard_fn()',
  library_items_no_truncate: 'CREATE TRIGGER library_items_no_truncate BEFORE TRUNCATE ON public.library_items FOR EACH STATEMENT EXECUTE FUNCTION library_no_truncate_fn()',
  library_versions_no_truncate: 'CREATE TRIGGER library_versions_no_truncate BEFORE TRUNCATE ON public.library_versions FOR EACH STATEMENT EXECUTE FUNCTION library_no_truncate_fn()',
  library_events_no_truncate: 'CREATE TRIGGER library_events_no_truncate BEFORE TRUNCATE ON public.library_events FOR EACH STATEMENT EXECUTE FUNCTION library_no_truncate_fn()',
};

/** A catalog exactly as a healthy Postgres 16 would return it. */
function healthy(): CatalogRows {
  const o = (k: string) => LIBRARY_OBJECTS.filter((x) => x.kind === k);
  return {
    tables: [...LIBRARY_TABLES],
    indexes: o('index').map((x) => ({ name: x.name, table: x.table, def: PG[x.name] })),
    checks: o('check').map((x) => ({ name: x.name, table: x.table, def: PG[x.name] })),
    fks: o('fk').map((x) => ({ name: x.name, table: x.table, def: PG[x.name] })),
    triggers: o('trigger').map((x: any) => ({ name: x.name, table: x.table, enabled: 'O', def: PG[x.name], body: x.body })),
    notNull: Object.entries(REQUIRED).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`)),
  };
}

describe('ensureLibrarySchema: statements', () => {
  test('five new tables, each created only if missing; no statement touches an existing table', () => {
    const sql = libraryStatements();
    expect(LIBRARY_TABLES).toEqual(['library_items', 'library_versions', 'library_grants', 'library_installs', 'library_events']);
    for (const t of LIBRARY_TABLES) expect(sql.some((s) => s.includes(`CREATE TABLE IF NOT EXISTS ${t} (`))).toBe(true);
    const touched = new Set(sql.flatMap((s) => [...s.matchAll(/\b(?:TABLE|ON|REFERENCES|INTO)\s+(?:IF NOT EXISTS\s+)?([a-z_]+)/gi)].map((m) => m[1].toLowerCase())));
    // The only other names are the catalog tables the trigger check reads, and their one-letter join aliases.
    for (const t of touched) expect(t.startsWith('library_') || ['pg_trigger', 'pg_class', 'pg_namespace', 'c', 'n', 't'].includes(t)).toBe(true);
    expect(sql.filter((s) => /^\s*(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i.test(s))).toEqual([]);
  });

  test('every index is created if missing, functions are replaced with the right body, and a trigger is created only if missing', () => {
    const sql = libraryStatements();
    for (const o of LIBRARY_OBJECTS.filter((x) => x.kind === 'index')) expect(sql).toContain((o as any).sql);
    expect(sql.some((s) => s.includes('CREATE OR REPLACE FUNCTION library_versions_guard_fn()') && s.includes(VERSION_GUARD_BODY))).toBe(true);
    expect(sql.some((s) => s.includes('CREATE OR REPLACE FUNCTION library_events_guard_fn()') && s.includes(EVENTS_GUARD_BODY))).toBe(true);
    for (const t of ['library_versions_guard', 'library_events_guard', 'library_items_no_truncate', 'library_versions_no_truncate', 'library_events_no_truncate']) expect(sql.some((s) => s.includes(`IF NOT EXISTS (SELECT 1 FROM pg_trigger`) && s.includes(`t.tgname = '${t}'`))).toBe(true);
    expect(sql.filter((s) => s.includes('CREATE OR REPLACE FUNCTION library_no_truncate_fn()') && s.includes(NO_TRUNCATE_BODY)).length).toBe(1); // one function, three triggers
  });

  test('every CHECK rule readiness checks is in a CREATE TABLE, with the same meaning', () => {
    const sql = libraryStatements().join('\n');
    for (const o of LIBRARY_OBJECTS.filter((x) => x.kind === 'check') as any[]) {
      // The rule's text, up to its own closing parenthesis (rules hold nested parentheses).
      const at = sql.indexOf(`CONSTRAINT ${o.name} CHECK (`);
      expect(at).toBeGreaterThan(-1);
      const open = sql.indexOf('(', at);
      let depth = 0, end = -1;
      for (let i = open; i < sql.length; i++) { if (sql[i] === '(') depth++; if (sql[i] === ')' && --depth === 0) { end = i; break; } }
      expect(normalizeDef(sql.slice(open + 1, end))).toBe(normalizeDef(o.def));
    }
  });

  test('a failed statement is logged and the rest still run (boot never stops here)', async () => {
    const ran: string[] = [];
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await ensureLibrarySchema(async (s) => { ran.push(s); if (ran.length === 2) throw Object.assign(new Error('boom\nmore'), { name: 'SequelizeDatabaseError' }); });
    expect(ran.length).toBe(libraryStatements().length);
    expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({ event: 'library_schema_statement_failed', error_class: 'SequelizeDatabaseError', context: { message: 'boom' } });
    warn.mockRestore();
  });
});

describe('ensureLibrarySchema: readiness compares meaning, not printed text (D5)', () => {
  test('a healthy Postgres catalog is ready', () => {
    expect(libraryProblems(healthy())).toEqual([]);
  });

  test('the same objects printed differently (spacing, schema, casts, parentheses) are still the same', () => {
    const cat = healthy();
    cat.indexes[0].def = 'CREATE   UNIQUE INDEX library_items_owner_name ON library_items (owner_email, type, lower(name))';
    cat.checks[0].def = "CHECK (type IN ('skill','prompt'))";
    cat.triggers[0].body = '\n  ' + VERSION_GUARD_BODY.replace(/\n/g, '\r\n  ') + '  ';
    expect(libraryProblems(cat)).toEqual([]);
  });

  test.each([
    ['a missing table', (c: CatalogRows) => { c.tables = c.tables.filter((t) => t !== 'library_grants'); }, 'table library_grants is missing'],
    ['a missing index', (c: CatalogRows) => { c.indexes.shift(); }, 'index library_items_owner_name is missing'],
    ['a unique index that is no longer unique', (c: CatalogRows) => { c.indexes[0].def = c.indexes[0].def.replace('UNIQUE ', ''); }, 'index library_items_owner_name is not the expected one'],
    ['a partial index without its condition', (c: CatalogRows) => { c.indexes[1].def = c.indexes[1].def.replace(/ WHERE.*$/, ''); }, 'index library_items_listed_name is not the expected one'],
    ['an index on fewer columns', (c: CatalogRows) => { c.indexes[6].def = c.indexes[6].def.replace(', device_id', ''); }, 'index library_installs_person_item_device is not the expected one'],
    ['an index on another table', (c: CatalogRows) => { c.indexes[0].table = 'library_versions'; }, 'index library_items_owner_name is not the expected one'],
    ['a missing CHECK rule', (c: CatalogRows) => { c.checks.shift(); }, 'check library_items_type_check is missing'],
    ['a CHECK rule that allows one more value', (c: CatalogRows) => { c.checks[0].def = c.checks[0].def.replace("'prompt'::character varying", "'prompt'::character varying, 'agent'::character varying"); }, 'check library_items_type_check is not the expected one'],
    ['a CHECK rule with a weaker operator', (c: CatalogRows) => { c.checks[2].def = c.checks[2].def.replace(' ~ ', ' ~* '); }, 'check library_versions_sha256_check is not the expected one'],
    ['a CHECK rule replaced by CHECK (true)', (c: CatalogRows) => { c.checks[5].def = 'CHECK (true)'; }, 'check library_versions_envelope_hash_check is not the expected one'],
    ['a missing trigger', (c: CatalogRows) => { c.triggers.shift(); }, 'trigger library_versions_guard is missing'],
    ['a disabled trigger', (c: CatalogRows) => { c.triggers[0].enabled = 'D'; }, 'trigger library_versions_guard does not fire in normal sessions (enabled = D)'],
    ['a trigger whose function was changed', (c: CatalogRows) => { c.triggers[0].body = 'BEGIN RETURN NEW; END'; }, 'trigger library_versions_guard runs a changed function'],
    ['a trigger that no longer fires on DELETE', (c: CatalogRows) => { c.triggers[1].def = c.triggers[1].def.replace('DELETE OR ', ''); }, 'trigger library_events_guard is not the expected one'],
    ['a trigger left to fire only during replication (ENABLE REPLICA)', (c: CatalogRows) => { c.triggers[0].enabled = 'R'; }, 'trigger library_versions_guard does not fire in normal sessions (enabled = R)'],
    ['a truncate guard dropped', (c: CatalogRows) => { c.triggers = c.triggers.filter((t) => t.name !== 'library_events_no_truncate'); }, 'trigger library_events_no_truncate is missing'],
    ['a CHECK rule weakened only by letter case', (c: CatalogRows) => { c.checks[2].def = c.checks[2].def.replace('[0-9a-f]', '[0-9A-f]'); }, 'check library_versions_sha256_check is not the expected one'],
    ['a CHECK rule whose allowed values changed case', (c: CatalogRows) => { c.checks[3].def = c.checks[3].def.replace("'approved'", "'APPROVED'"); }, 'check library_versions_status_check is not the expected one'],
    ['a missing foreign key', (c: CatalogRows) => { c.fks.shift(); }, 'foreign key library_versions_item_fk is missing'],
    ['a foreign key to another column', (c: CatalogRows) => { c.fks[1].def = 'FOREIGN KEY (version_id) REFERENCES library_items(id)'; }, 'foreign key library_grants_version_fk is not the expected one'],
    ['a column that lost NOT NULL', (c: CatalogRows) => { c.notNull = c.notNull.filter((x) => x !== 'library_versions.envelope'); }, 'column library_versions.envelope is no longer NOT NULL'],
  ])('%s is not ready, and the problem names it', (_what, change, problem) => {
    const cat = healthy();
    change(cat);
    expect(libraryProblems(cat)).toEqual([problem]);
  });

  test('quoted values keep their case and spacing; everything outside quotes ignores case, spacing, casts and brackets', () => {
    expect(normalizeDef("CHECK (status IN ('A', 'b'))")).not.toBe(normalizeDef("status IN ('a', 'b')"));
    expect(normalizeDef("CHECK (STATUS IN ('a', 'b'))")).toBe(normalizeDef("status in ('a','b')"));
    expect(normalizeDef("x = 'a b'")).not.toBe(normalizeDef("x = 'ab'"));
  });

  test('the function body hash ignores spacing only', () => {
    expect(bodyHash(' a\n  b ')).toBe(bodyHash('a b'));
    expect(bodyHash('a b')).not.toBe(bodyHash('a  c'));
  });

  test('readiness reads the catalog with every name cast to text and IN lists that are never empty, and never throws', async () => {
    const seen: Array<[string, any]> = [];
    const cat = healthy();
    const query = async (sql: string, r: any) => {
      seen.push([sql, r]);
      if (sql.includes('information_schema.tables')) return cat.tables.map((t) => t); // bare strings, as production returned them
      if (sql.includes('pg_index')) return cat.indexes;
      if (sql.includes("contype = 'c'")) return cat.checks;
      if (sql.includes("contype = 'f'")) return cat.fks;
      if (sql.includes('information_schema.columns')) return cat.notNull;
      return cat.triggers;
    };
    expect(await libraryReadiness(query)).toEqual({ ready: true, problems: [] });
    for (const [sql, r] of seen) { expect(sql).toMatch(/::text IN \(:names\)/); expect(r.names.length).toBeGreaterThan(0); expect(sql).not.toMatch(/ANY\(/); }
    expect(await readLibraryCatalog(query)).toMatchObject({ tables: [...LIBRARY_TABLES] });
    const broken = await libraryReadiness(async () => { throw new Error('connection refused\nstack'); });
    expect(broken).toEqual({ ready: false, problems: ['the catalog could not be read: connection refused'] });
  });
});
