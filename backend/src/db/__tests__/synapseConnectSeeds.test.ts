import fs from 'fs';
import path from 'path';
import { DEFAULT_FIELD_SOURCE, ENTRY_POINTS, REGISTRY_SOURCE, SEED_SQL, SIGNATURE_FIELD_SOURCE, seedSynapseConnect } from '../synapseConnectSeeds';
import { ARRIVAL_METHODS } from '../../services/synapseConnect/connectLeadBridge';
import { ensureSynapseConnectSchema } from '../ensureSynapseConnectSchema';
import { fakeDb } from './synapseConnectFakeDb';

/**
 * SC1.1a: the registry LeadSource, the EntryPoints (five, plus card_signup from SC8.3) and the standing default source are seeded idempotently by
 * natural key. Acceptance: seed twice gives exactly one LeadSource, six EntryPoint, one default source row and (SC8.4) one
 * active "Email signature" row.
 */
let errSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;
beforeEach(() => {
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { errSpy.mockRestore(); warnSpy.mockRestore(); logSpy.mockRestore(); });

const errorClasses = (spy: jest.SpyInstance): string[] => spy.mock.calls.map((c) => JSON.parse(c[0] as string).error_class);

describe('seedSynapseConnect', () => {
  it('seeds the exact rows the design note names', async () => {
    const db = fakeDb();
    expect(await seedSynapseConnect(db.query)).toEqual([]);
    expect(db.leadSources).toEqual([expect.objectContaining({
      slug: 'synapse-connect', name: "Synapse Connect (Ali's card)", domain: 'enterprise.colaberry.ai', source_type: 'field', is_active: false,
    })]);
    expect(db.entryPoints.map((e) => e.slug).sort()).toEqual(['captured_card', 'captured_voice', 'card_blueprint', 'card_exchange', 'card_handoff', 'card_signup', 'pack_demo']);
    expect(db.entryPoints.every((e) => e.source_id === db.leadSources[0].id)).toBe(true);
    // Inactive: the public registry ingest must keep refusing source=synapse-connect (SC2.5 audit); the bridge never needs it active.
    expect(db.entryPoints.map((e) => e.is_active)).toEqual([false, false, false, false, false, false, false]);
    expect(db.fieldSources).toEqual([expect.objectContaining({
      slug: 'printed-card', code: 'card', name: 'Printed business card', kind: 'standing', is_default: true, is_active: false,
      lead_source_id: db.leadSources[0].id,
    }), expect.objectContaining({
      slug: 'email-signature', code: 'sig', name: 'Email signature', kind: 'standing', is_default: false, is_active: true,
      lead_source_id: db.leadSources[0].id,
    }), expect.objectContaining({
      // Card performance: /ali?s=li, so LinkedIn visits stop landing in the printed-card bucket.
      slug: 'linkedin', code: 'li', name: 'LinkedIn', kind: 'standing', is_default: false, is_active: true,
      lead_source_id: db.leadSources[0].id,
    })]);
    // No created_by: the one-active index and every activate/stop write are scoped to a created_by.
    expect(SEED_SQL.signatureSource).not.toMatch(/created_by/);
  });

  it('every bridge arrival method has a seeded entry point (so the bridge never logs one missing), pack_demo included', () => {
    const seeded = new Set(ENTRY_POINTS.map((e) => e.slug as string));
    for (const m of ARRIVAL_METHODS) expect(seeded).toContain(m);
  });

  it('seed twice gives exactly one LeadSource, seven EntryPoints, one default source and one signature source', async () => {
    const db = fakeDb();
    await seedSynapseConnect(db.query);
    const snapshot = JSON.stringify([db.leadSources, db.entryPoints, db.fieldSources]);
    expect(await seedSynapseConnect(db.query)).toEqual([]);
    expect([db.leadSources.length, db.entryPoints.length, db.fieldSources.length]).toEqual([1, 7, 3]);
    expect(JSON.stringify([db.leadSources, db.entryPoints, db.fieldSources])).toBe(snapshot);
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('an existing lead_sources row with the same slug is reused, never edited, and the entry points hang off it', async () => {
    const db = fakeDb();
    db.leadSources.push({ id: 'pre-existing', slug: 'synapse-connect', name: 'Renamed by an operator', domain: 'x.example', source_type: null, is_active: true });
    expect(await seedSynapseConnect(db.query)).toEqual([]);
    expect(db.leadSources).toHaveLength(1);
    expect(db.leadSources[0]).toMatchObject({ id: 'pre-existing', name: 'Renamed by an operator' });
    expect(new Set(db.entryPoints.map((e) => e.source_id))).toEqual(new Set(['pre-existing']));
    expect(db.fieldSources[0].lead_source_id).toBe('pre-existing');
  });

  it('a partial earlier run (two entry points, no default) is completed without duplicates', async () => {
    const db = fakeDb();
    db.leadSources.push({ id: 'src', slug: 'synapse-connect' });
    db.entryPoints.push({ id: 'e1', source_id: 'src', slug: 'card_exchange' }, { id: 'e2', source_id: 'src', slug: 'captured_voice' });
    expect(await seedSynapseConnect(db.query)).toEqual([]);
    expect(db.entryPoints).toHaveLength(7);
    expect(db.entryPoints.filter((e) => e.slug === 'card_exchange')).toEqual([expect.objectContaining({ id: 'e1' })]);
    expect(db.fieldSources).toHaveLength(3);
  });

  it('another default source already present: no second default, and the check still passes (one default)', async () => {
    const db = fakeDb();
    db.fieldSources.push({ id: 'f', slug: 'office-qr', code: 'ofc', is_default: true });
    expect(await seedSynapseConnect(db.query)).toEqual([]);
    expect(db.fieldSources.filter((f) => f.is_default)).toHaveLength(1);
    expect(db.fieldSources[0].slug).toBe('office-qr');
  });

  it('SC8.4: a same-slug row an operator made with another code does not satisfy the check (the link /ali?s=sig would not resolve)', async () => {
    const db = fakeDb();
    db.fieldSources.push({ id: 'op', slug: 'email-signature', code: 'mysig1', is_default: false, is_active: true });
    expect(await seedSynapseConnect(db.query)).toEqual(['field_lead_sources:email-signature']);
    expect(db.fieldSources.filter((f) => f.slug === 'email-signature')).toEqual([expect.objectContaining({ id: 'op', code: 'mysig1' })]);
    expect(errorClasses(errSpy)).toContain('SchemaInvariantViolation');
  });

  it('SC8.4: an inactive signature row does not satisfy the check (an inactive code falls back to the printed card)', async () => {
    const db = fakeDb();
    db.fieldSources.push({ id: 'old', slug: 'email-signature', code: 'sig', is_default: false, is_active: false });
    expect(await seedSynapseConnect(db.query)).toEqual(['field_lead_sources:email-signature']);
  });

  it('the registry insert failing (e.g. source_type column absent) reports every seed missing and never throws', async () => {
    const db = fakeDb({ failSeed: 'lead_sources' });
    const missing = await seedSynapseConnect(db.query);
    expect(missing).toEqual(['lead_sources:synapse-connect', ...ENTRY_POINTS.map((e) => `entry_points:${e.slug}`), 'field_lead_sources:printed-card', 'field_lead_sources:email-signature', 'field_lead_sources:linkedin']);
    expect(errorClasses(warnSpy)).toContain('SeedStatementFailed');
    expect(errorClasses(errSpy)).toContain('SchemaInvariantViolation');
    expect(db.entryPoints).toHaveLength(0);
  });

  it('entry points failing are reported by slug; the default source is still seeded', async () => {
    const db = fakeDb({ failSeed: 'entry_points' });
    expect(await seedSynapseConnect(db.query)).toEqual(ENTRY_POINTS.map((e) => `entry_points:${e.slug}`));
    expect(db.fieldSources).toHaveLength(3);
    expect(errorClasses(errSpy)).toContain('SchemaInvariantViolation');
  });

  it('the field source inserts failing are reported (default and signature)', async () => {
    const db = fakeDb({ failSeed: 'field_lead_sources' });
    expect(await seedSynapseConnect(db.query)).toEqual(['field_lead_sources:printed-card', 'field_lead_sources:email-signature', 'field_lead_sources:linkedin']);
  });

  it('every insert is keyed on its natural key with ON CONFLICT DO NOTHING, and none updates', () => {
    expect(SEED_SQL.registry).toMatch(/ON CONFLICT \(slug\) DO NOTHING$/);
    expect(SEED_SQL.entryPoint).toMatch(/ON CONFLICT \(source_id, slug\) DO NOTHING$/);
    expect(SEED_SQL.defaultSource).toMatch(/ON CONFLICT DO NOTHING$/);
    expect(SEED_SQL.signatureSource).toMatch(/ON CONFLICT DO NOTHING$/);
    // The fake DB answers by statement prefix, so the real WHERE is pinned here (Postgres runs it in the integration tier).
    expect(SEED_SQL.signatureCheck).toBe('SELECT id FROM field_lead_sources WHERE slug = :slug AND code = :code AND is_active');
    for (const sql of Object.values(SEED_SQL)) expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|ALTER)\b|DO UPDATE/);
  });

  it('constants match the design note and the kit (registry slug, the arrival methods, printed-card default)', () => {
    // card_signup is named by the Release 5 note (D1), the rest by R0.
    const note = ['R0_DESIGN_NOTE.md', 'R5_DESIGN_NOTE.md']
      .map((f) => fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'docs', 'synapse-connect', f), 'utf8')).join('\n');
    expect(note).toContain(`slug \`${REGISTRY_SOURCE.slug}\``);
    expect(note).toContain(REGISTRY_SOURCE.name);
    // pack_demo is Solution Packs R1 (SP1.2), not a Connect release: its authority is the bridge's ARRIVAL_METHODS (pinned above).
    for (const ep of ENTRY_POINTS.filter((e) => e.slug !== 'pack_demo')) expect(note).toContain(`\`${ep.slug}\``);
    const kit = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'docs', 'synapse-connect', 'seed', 'lead_source_examples.json'), 'utf8'));
    expect(JSON.stringify(kit)).toContain(`"slug":"${DEFAULT_FIELD_SOURCE.slug}"`);
    expect(note).toContain(`"${SIGNATURE_FIELD_SOURCE.name}"`);
    for (const ep of ENTRY_POINTS) expect(['landing_page', 'form', 'cta', 'campaign_link', 'partner_link', 'signup', 'application', 'intake']).toContain(ep.entry_type);
  });
});

describe('ensureSynapseConnectSchema seeds at boot', () => {
  it('boot twice: ok both times, one registry row, seven entry points, the default and the signature source', async () => {
    const db = fakeDb();
    const a = await ensureSynapseConnectSchema(db.query);
    const b = await ensureSynapseConnectSchema(db.query);
    expect(a).toEqual({ ok: true, missing: [], missingIndexes: [], missingSeeds: [] });
    expect(b).toEqual(a);
    expect([db.leadSources.length, db.entryPoints.length, db.fieldSources.length]).toEqual([1, 7, 3]);
  });

  it('a seed gap makes the ensure report ok false with the gap named', async () => {
    const res = await ensureSynapseConnectSchema(fakeDb({ failSeed: 'field_lead_sources' }).query);
    expect(res).toMatchObject({ ok: false, missingSeeds: ['field_lead_sources:printed-card', 'field_lead_sources:email-signature', 'field_lead_sources:linkedin'] });
  });
});
