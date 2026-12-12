import fs from 'fs';
import path from 'path';
import {
  COMMERCIAL_OFFER_STATEMENTS,
  REQUIRED_TABLES,
  COMMERCIAL_OFFER_KINDS as DDL_KINDS,
  COMMERCIAL_OFFER_STATUSES as DDL_STATUSES,
  COMMERCIAL_OFFER_LINK_STATES as DDL_LINK_STATES,
} from '../ensureCommercialOfferSchema';
import { modelsByTable, modelColumnNames, parseCreatedTables } from './schemaParityHelpers';
// Register the models so sequelize.models knows them (Model.init needs no DB connection).
import { COMMERCIAL_OFFER_KINDS, COMMERCIAL_OFFER_STATUSES } from '../../models/CommercialOffer';
import { COMMERCIAL_OFFER_LINK_STATES } from '../../models/CommercialOfferServiceLink';

/**
 * DDL/model parity, the additive-only guarantee, and the two invariants that make this phase safe to merge
 * before anything reads the tables.
 *
 * Four things are asserted here that the sibling schema tests do not assert, because this table differs from
 * them on purpose and a difference nobody tests is a difference nobody meant:
 *
 *   - NO REAL PRICE IS IN THE DDL. This repository is public. A price committed here would be a published price
 *     list, which is a commercial disclosure nobody approved, and the figures are meant to live only in the
 *     database. The guard is mechanical rather than a reviewer's attention.
 *   - NOTHING READS THE STORE YET. This phase is a store and its models and nothing else, so it can be reverted
 *     without touching a live code path. The allowlist below is the proof; a later phase widens it deliberately,
 *     in the same change that starts reading.
 *   - EVERY PRICE COLUMN IS NULLABLE WITH NO DEFAULT. An offer with no price must read as "not priced yet",
 *     never as free.
 *   - THE CONSTANT SETS AGREE between the schema module and the models. Two copies of an enum that drift leave
 *     a row the DDL will store and the model's type says cannot exist.
 */
describe('ensureCommercialOfferSchema — DDL and models agree', () => {
  const created = parseCreatedTables(COMMERCIAL_OFFER_STATEMENTS);

  it('creates exactly the two expected tables', () => {
    expect(created.map((c) => c.table).sort()).toEqual([...REQUIRED_TABLES].sort());
  });

  it('every created column is declared as a model attribute', () => {
    const byTable = modelsByTable();
    const missing: string[] = [];
    for (const { table, columns } of created) {
      const model = byTable[table];
      // A table with no registered model is the failure this whole test family exists to catch.
      expect(model).toBeDefined();
      const mapped = modelColumnNames(model);
      for (const column of columns) if (!mapped.has(column)) missing.push(`${table}.${column}`);
    }
    expect(missing).toEqual([]);
  });

  it('declares no model attribute that the DDL will not create', () => {
    const byTable = modelsByTable();
    const extra: string[] = [];
    for (const { table, columns } of created) {
      const model = byTable[table];
      if (!model) continue;
      const ddl = new Set(columns);
      for (const field of modelColumnNames(model)) if (!ddl.has(field)) extra.push(`${table}.${field}`);
    }
    expect(extra).toEqual([]);
  });

  it('is additive only and idempotent (every statement is CREATE ... IF NOT EXISTS, no ALTER at all)', () => {
    const joined = COMMERCIAL_OFFER_STATEMENTS.join('\n').toUpperCase();
    expect(joined).not.toMatch(/DROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX|DEFAULT|NOT\s+NULL)/);
    expect(joined).not.toMatch(/RENAME|TRUNCATE|DELETE\s+FROM|ALTER\s+/);
    for (const sql of COMMERCIAL_OFFER_STATEMENTS) {
      expect(sql).toMatch(/^CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX)\s+IF\s+NOT\s+EXISTS/i);
    }
  });

  it('alters no table that already existed (the capability catalog is left exactly as it is)', () => {
    // The whole premise of the split: `service_offerings` is touched only as a foreign-key parent.
    //
    // CREATE TABLE and CREATE INDEX are matched separately on purpose. A single pattern that looked for an
    // optional `ON <table>` anywhere in the statement read the `ON DELETE CASCADE` inside the link table's body
    // and reported the table being touched as "DELETE" — the check then failed on correct DDL, which is the
    // failure mode that makes a guard get deleted rather than fixed.
    const createdTables = new Set(created.map((c) => c.table));
    for (const sql of COMMERCIAL_OFFER_STATEMENTS) {
      const table = /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)/i.exec(sql);
      const index = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+(\w+)/i.exec(sql);
      const touched = table ? table[1] : index ? index[1] : null;
      expect(touched).not.toBeNull();
      expect(createdTables.has(touched as string)).toBe(true);
    }
  });

  it('contains NO REAL PRICE — the repo is public, prices live only in the database', () => {
    for (const sql of COMMERCIAL_OFFER_STATEMENTS) {
      // Strip the only legitimate digits in the DDL: NUMERIC(precision, scale).
      const withoutPrecision = sql.replace(/NUMERIC\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, 'NUMERIC');
      expect(withoutPrecision).not.toMatch(/\d{3,}/);
      expect(withoutPrecision).not.toMatch(/\$\s*\d/);
    }
  });

  it('leaves every price column nullable with no default, so empty means "not priced yet", never free', () => {
    const offerDdl = COMMERCIAL_OFFER_STATEMENTS.find((s) => /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+commercial_offers\s*\(/i.test(s)) as string;
    expect(offerDdl).toBeDefined();
    const money = ['price_monthly', 'price_once', 'deposit_usd', 'delivery_hours_monthly'];
    for (const col of money) {
      const line = offerDdl.split('\n').find((l) => new RegExp(`^\\s*${col}\\s`).test(l));
      expect(line).toBeDefined();
      // Trailing comma allowed: these are column definitions inside a CREATE TABLE body, so every line but
      // the last carries one. Anchoring without it failed on correct DDL.
      expect(line as string).toMatch(/NUMERIC\s*\(\s*\d+\s*,\s*\d+\s*\)\s*,?\s*$/);
      expect(line as string).not.toMatch(/NOT\s+NULL|DEFAULT/i);
    }
    // term_months too: a null term is an open-ended retainer, not a zero-month one.
    expect(offerDdl).toMatch(/term_months\s+INTEGER\s*,/);
  });

  it('defaults a new offer to `draft` and a new mapping to `suggested` (never an unreviewed claim)', () => {
    const offerDdl = COMMERCIAL_OFFER_STATEMENTS.find((s) => /commercial_offers\s*\(/i.test(s)) as string;
    expect(offerDdl).toMatch(/status\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'draft'/i);
    expect(offerDdl).toMatch(/kind\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'plan'/i);
    const linkDdl = COMMERCIAL_OFFER_STATEMENTS.find((s) => /commercial_offer_service_links\s*\(/i.test(s)) as string;
    expect(linkDdl).toMatch(/state\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'suggested'/i);
  });

  it('cascades from BOTH link parents, so a deletion can neither orphan a link nor be blocked by one', () => {
    const linkDdl = COMMERCIAL_OFFER_STATEMENTS.find((s) => /commercial_offer_service_links\s*\(/i.test(s)) as string;
    expect(linkDdl).toMatch(/offer_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+commercial_offers\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    expect(linkDdl).toMatch(/service_offering_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+service_offerings\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    // Every REFERENCES in the whole set carries a cascade; a bare one would block a future delete.
    const refs = COMMERCIAL_OFFER_STATEMENTS.join('\n').match(/REFERENCES\s+\w+\(id\)[^,\n]*/gi) || [];
    expect(refs.length).toBe(2);
    for (const ref of refs) expect(ref).toMatch(/ON\s+DELETE\s+CASCADE/i);
  });

  it('enforces one offer per slug and one link per pair', () => {
    const slugIdx = COMMERCIAL_OFFER_STATEMENTS.find((s) => s.includes('commercial_offers_tenant_slug_idx'));
    expect(slugIdx).toMatch(/CREATE\s+UNIQUE\s+INDEX/i);
    expect(slugIdx).toMatch(/\(\s*tenant_id\s*,\s*slug\s*\)/);
    const pairIdx = COMMERCIAL_OFFER_STATEMENTS.find((s) => s.includes('commercial_offer_service_links_pair_idx'));
    expect(pairIdx).toMatch(/CREATE\s+UNIQUE\s+INDEX/i);
    expect(pairIdx).toMatch(/\(\s*offer_id\s*,\s*service_offering_id\s*\)/);
  });

  it('indexes the hot read path (tenant_id, status) and both link directions', () => {
    const joined = COMMERCIAL_OFFER_STATEMENTS.join('\n');
    expect(joined).toMatch(/commercial_offers_tenant_status_idx[\s\S]*?\(\s*tenant_id\s*,\s*status\s*\)/);
    expect(joined).toMatch(/by_offer_idx[\s\S]*?\(\s*offer_id\s*,\s*state\s*\)/);
    expect(joined).toMatch(/by_service_idx[\s\S]*?\(\s*service_offering_id\s*,\s*state\s*\)/);
  });

  it('keeps the schema module and the models on the same constant sets', () => {
    expect([...COMMERCIAL_OFFER_KINDS]).toEqual([...DDL_KINDS]);
    expect([...COMMERCIAL_OFFER_STATUSES]).toEqual([...DDL_STATUSES]);
    expect([...COMMERCIAL_OFFER_LINK_STATES]).toEqual([...DDL_LINK_STATES]);
    // The DDL defaults must be members of their own sets.
    expect(DDL_STATUSES).toContain('draft');
    expect(DDL_KINDS).toContain('plan');
    expect(DDL_LINK_STATES).toContain('suggested');
  });
});

/**
 * The phase boundary, asserted mechanically.
 *
 * This change creates a store and stops. The value of stopping is that it can be reviewed and reverted without
 * touching a code path that serves a customer today — and that claim is only worth making if something checks
 * it. The allowlist is the claim. A later phase that starts reading these tables widens it in the same change,
 * which is the point: the widening is visible in the diff rather than implied by it.
 */
const SRC_ROOTS = ['backend/src', 'frontend/src'];
const ALLOWED_TO_REFERENCE = [
  'backend/src/db/ensureCommercialOfferSchema.ts',
  'backend/src/db/__tests__/ensureCommercialOfferSchema.test.ts',
  'backend/src/models/CommercialOffer.ts',
  'backend/src/models/CommercialOfferServiceLink.ts',
  // The boot registration, which CREATES the tables and reads nothing out of them.
  'backend/src/server.ts',
];
const NEEDLE = /commercial_offers|commercial_offer_service_links|CommercialOffer/;

function walkSources(dir: string, out: string[]): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSources(full, out);
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * The sweep runs at MODULE SCOPE, not inside an `it()`, and reads as latin1.
 *
 * Both are deliberate. There are roughly fifteen thousand source files across the two trees, and
 * `bootSchemaCreatable.test.ts` records that a walk of the backend tree alone "costs about ten seconds" —
 * comfortably past jest's five-second default per-test timeout, which this project does not raise. Module
 * evaluation is not bound by that timeout, so doing the I/O here means the assertion below cannot flake on a
 * slow runner, and the `it()` still carries an explicit generous timeout as a second line of defence. latin1
 * skips UTF-8 decoding for what is only ever an ASCII substring search.
 */
// __dirname is backend/src/db/__tests__, so the repo root is four levels up.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SOURCE_FILES = SRC_ROOTS.flatMap((r) => walkSources(path.join(REPO_ROOT, r), []));
const REFERENCING_FILES = SOURCE_FILES
  .filter((f) => {
    try {
      return NEEDLE.test(fs.readFileSync(f, 'latin1'));
    } catch {
      return false;
    }
  })
  .map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/'))
  .sort();

describe('ensureCommercialOfferSchema — the offer store is read by nothing yet', () => {
  it('sweeps a real population, so a passing sweep is not an empty one', () => {
    // Without this, a wrong root path would make the assertion below pass by finding nothing at all.
    expect(SOURCE_FILES.length).toBeGreaterThan(1000);
  });

  it('is referenced only by its own schema, models, test and the boot registration', () => {
    expect(REFERENCING_FILES).toEqual([...ALLOWED_TO_REFERENCE].sort());
  }, 60000);

  it('names every allowlisted file as one that really exists', () => {
    // A stale allowlist entry would quietly widen what the sweep permits.
    for (const rel of ALLOWED_TO_REFERENCE) {
      expect(fs.existsSync(path.join(REPO_ROOT, rel))).toBe(true);
    }
  });
});
