/**
 * SC5.4 integration tier: contactService with its REAL Postgres deps (contactStore) and the REAL connectLeadBridge and
 * createLead. connect_contacts is built from the real ensure statements (its CREATE TABLE and both unique indexes), so
 * capture_id replay and the per-source email rule are the database's, not a fake's. Warm-campaign enrollment and the
 * enterprise intake are spied, as in the sibling suites. Invented people only (public repo).
 *
 * Running it: CI's integration tier gives this suite its own database. Locally:
 *   initdb -U postgres -A trust, pg_ctl start -o "-p 55454", then
 *   DATABASE_URL=postgres://postgres@127.0.0.1:55454/postgres npx jest connectContacts.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates tables.
 */
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[connectContacts.integration] SKIPPED: no DATABASE_URL. It is NOT evidence contacts save correctly unless it ran.');
}

describeIfDb('connect contacts against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let svc: typeof import('../contactService');
  let deps: import('../contactService').ContactDeps;
  let enrollSpy: jest.SpyInstance;
  let intakeSpy: jest.SpyInstance;
  const SOURCE_ID = '0f1e0000-0000-4000-8000-0000000000d4';
  const SLUG = 'expo-hall-2027-02-20';
  const ALI = '11111111-1111-4111-8111-111111111111';

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };
  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = { type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}) };
    }
    await explain(`creating ${model.getTableName()}`, () => sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never));
  }

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const Lead = (await import('../../../models/Lead')).default as unknown as ModelStatic<Model>;
    const Activity = (await import('../../../models/Activity')).default as unknown as ModelStatic<Model>;
    const { FieldLeadSource, ConnectSession } = await import('../../../models/synapseConnectModels');
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    const models = await import('../../../models');
    const sequenceService = await import('../../sequenceService');
    const EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as { create: (...a: unknown[]) => unknown };
    svc = await import('../contactService');
    deps = (await import('../contactStore')).sequelizeContactDeps;

    await explain('pgcrypto', () => sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    for (const m of [Lead, Activity, FieldLeadSource, ConnectSession]) await createFromModel(m as unknown as ModelStatic<Model>);
    // connect_cards too: an edit to the email or name withdraws the card's approval in the same statement (contactStore.update).
    const contactDdl = SYNAPSE_CONNECT_SCHEMA_STATEMENTS.filter((q) => /^\s*CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS \S*connect_(contacts|cards)\b/.test(q) || /ON connect_(contacts|cards) /.test(q) || /^\s*ALTER TABLE connect_(contacts|cards) /.test(q));
    expect(contactDdl.length).toBeGreaterThanOrEqual(3);
    for (const q of contactDdl) await explain('connect_contacts DDL', () => sequelize.query(q));
    await explain('creating lead_sources', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS lead_sources (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug VARCHAR(100) UNIQUE NOT NULL)'));
    await explain('creating entry_points', () => sequelize.query(
      'CREATE TABLE IF NOT EXISTS entry_points (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_id UUID NOT NULL, slug VARCHAR(100) NOT NULL, UNIQUE (source_id, slug))'));
    const [reg] = await sequelize.query(`INSERT INTO lead_sources (slug) VALUES ('synapse-connect') RETURNING id`) as [Array<{ id: string }>, unknown];
    await sequelize.query(`INSERT INTO entry_points (source_id, slug) VALUES (:s, 'captured_card'), (:s, 'captured_voice')`, { replacements: { s: reg[0].id } });
    await sequelize.query(
      `INSERT INTO field_lead_sources (id, slug, code, name, kind, lead_source_id, is_default, is_active, created_by, created_at, updated_at)
       VALUES (:id, :slug, 'x7p4', 'Expo hall', 'event', :reg, false, true, :ali, NOW(), NOW())`,
      { replacements: { id: SOURCE_ID, slug: SLUG, reg: reg[0].id, ali: ALI } });

    jest.spyOn((models as unknown as { Campaign: { findOne: (...a: unknown[]) => unknown } }).Campaign, 'findOne')
      .mockResolvedValue({ id: 'camp-1', name: 'Inbound Warm Lead Nurture', status: 'active', sequence_id: 'seq-1' } as never);
    enrollSpy = jest.spyOn(sequenceService, 'enrollLeadInSequence').mockResolvedValue(undefined as never);
    intakeSpy = jest.spyOn(EnterpriseIntake, 'create');
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE connect_cards, connect_contacts, activities, leads RESTART IDENTITY');
    enrollSpy.mockClear(); intakeSpy.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  const rows = async (table: string) => (await sequelize.query(`SELECT * FROM ${table} ORDER BY created_at`))[0] as Array<Record<string, unknown>>;
  const capture = (o: Record<string, unknown> = {}) => ({
    capture_id: 'cap-int-0001', method: 'card_photo',
    fields: { name: 'Marisol Ortega', title: 'Plant Manager', company: 'Ortega Fabrication', email: 'Marisol@Example.com', phone: '(555) 010-3344' },
    ...o,
  });

  it('capture replay: the same capture_id twice is one row, under the active source', async () => {
    const a = await svc.saveCapture(capture(), ALI, deps);
    const b = await svc.saveCapture(capture(), ALI, deps);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.contact.id).toBe(a.contact.id);
    const all = await rows('connect_contacts');
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ field_lead_source_id: SOURCE_ID, email: 'marisol@example.com', status: 'captured', capture_method: 'card_photo', created_by: ALI });
  });

  it('two saves of one capture at the same moment are one row', async () => {
    await Promise.all([svc.saveCapture(capture(), ALI, deps), svc.saveCapture(capture(), ALI, deps)]);
    expect(await rows('connect_contacts')).toHaveLength(1);
  });

  it('a second capture with the same email in this source returns the first contact (the database index decides)', async () => {
    const a = await svc.saveCapture(capture(), ALI, deps);
    const b = await svc.saveCapture(capture({ capture_id: 'cap-int-0002', fields: { name: 'M Ortega', email: 'MARISOL@example.com' } }), ALI, deps);
    expect(b).toMatchObject({ created: false });
    expect(b.contact.id).toBe(a.contact.id);
    expect(await rows('connect_contacts')).toHaveLength(1);
  });

  it('duplicate by email: an existing lead', async () => {
    await sequelize.query(`INSERT INTO leads (name, email, company, phone, status, created_at, updated_at) VALUES ('M. Ortega', 'marisol@example.com', '', '', 'new', NOW(), NOW())`);
    const r = await svc.saveCapture(capture(), ALI, deps);
    expect(r.duplicates.key).toBe('email');
    expect(r.duplicates.leads.map((l) => l.email)).toEqual(['marisol@example.com']);
  });

  it('duplicate by phone: a lead with the same digits in another format', async () => {
    await sequelize.query(`INSERT INTO leads (name, email, phone, status, created_at, updated_at) VALUES ('Someone', 'other@example.com', '+1 555.010.3344', 'new', NOW(), NOW())`);
    const r = await svc.saveCapture(capture(), ALI, deps);
    expect(r.duplicates).toMatchObject({ key: 'phone', leads: [{ email: 'other@example.com' }] });
  });

  it('duplicate by name plus company: another contact, any case and spacing', async () => {
    const first = await svc.saveCapture(capture({ capture_id: 'cap-int-0003', fields: { name: ' marisol ortega ', company: 'ORTEGA FABRICATION' } }), ALI, deps);
    const r = await svc.saveCapture(capture({ fields: { name: 'Marisol Ortega', company: 'Ortega Fabrication' } }), ALI, deps);
    expect(r.duplicates).toMatchObject({ key: 'name_company', leads: [], contacts: [{ id: first.contact.id }] });
  });

  it('no-email contact: confirmed, flagged, and no lead', async () => {
    const { contact } = await svc.saveCapture(capture({ fields: { name: 'Dev Patel', company: 'Patel Logistics' } }), ALI, deps);
    const r = await svc.confirmContact(contact.id, deps);
    expect(r.lead).toBeNull();
    expect(r.contact).toMatchObject({ status: 'confirmed', lead_id: null, lead_refused_reason: svc.NO_EMAIL_REASON });
    expect(await rows('leads')).toHaveLength(0);
  });

  it('confirm creates one lead under the capture source; a double tap and a concurrent tap add nothing', async () => {
    const { contact } = await svc.saveCapture({ ...capture(), private_note: 'Wants a quote by Friday.' }, ALI, deps);
    const first = await svc.confirmContact(contact.id, deps);
    await Promise.all([svc.confirmContact(contact.id, deps), svc.confirmContact(contact.id, deps)]);
    const leads = await rows('leads');
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ email: 'marisol@example.com', source: 'synapse_connect', form_type: 'captured_card', utm_campaign: SLUG, consent_contact: false });
    expect(String(leads[0].message ?? '')).not.toContain('quote');
    expect(first.contact).toMatchObject({ status: 'confirmed', lead_id: leads[0].id });
    expect(await rows('activities')).toHaveLength(1);
    expect(enrollSpy).not.toHaveBeenCalled();
    expect(intakeSpy).not.toHaveBeenCalled();
  });

  it('two contacts confirmed at the same moment with different emails are two leads; voice is captured_voice', async () => {
    const a = (await svc.saveCapture(capture(), ALI, deps)).contact;
    const b = (await svc.saveCapture(capture({ capture_id: 'cap-int-0004', method: 'voice', fields: { name: 'Kai Lund', email: 'kai@example.com' } }), ALI, deps)).contact;
    await Promise.all([svc.confirmContact(a.id, deps), svc.confirmContact(b.id, deps)]);
    const leads = await rows('leads');
    expect(leads.map((l) => l.form_type).sort()).toEqual(['captured_card', 'captured_voice']);
  });

  it('edit to an email another contact in this source holds is refused as a 409, the row unchanged', async () => {
    await svc.saveCapture(capture(), ALI, deps);
    const b = (await svc.saveCapture(capture({ capture_id: 'cap-int-0005', fields: { name: 'Kai Lund', email: 'kai@example.com' } }), ALI, deps)).contact;
    await expect(svc.editContact(b.id, { email: 'marisol@example.com' }, deps)).rejects.toMatchObject({ status: 409 });
    expect((await deps.byId(b.id))?.email).toBe('kai@example.com');
  });

  it('SC5.5 today: counts this source since Central midnight, a duplicate is not a new connection, sent includes opened', async () => {
    const { defaultCaptureDeps } = await import('../../../routes/admin/connectCaptureRoutes');
    const save = async (id: string, name: string, email: string) => (await svc.saveCapture(capture({ capture_id: id, fields: { name, email } }), ALI, deps)).contact;
    const a = await save('cap-int-t001', 'Ana Ruiz', 'ana@example.com');
    const b = await save('cap-int-t002', 'Ben Cole', 'ben@example.com');
    const c = await save('cap-int-t003', 'Cam Diaz', 'cam@example.com');
    const d = await save('cap-int-t004', 'Dee Park', 'dee@example.com');
    const old = await save('cap-int-t005', 'Eli Moss', 'eli@example.com');
    await sequelize.query("UPDATE connect_contacts SET status = 'sent' WHERE id = :id", { replacements: { id: a.id } });
    await sequelize.query("UPDATE connect_contacts SET status = 'opened' WHERE id = :id", { replacements: { id: b.id } });
    await sequelize.query('UPDATE connect_contacts SET duplicate_of = :of WHERE id = :id', { replacements: { of: c.id, id: d.id } });
    await sequelize.query("UPDATE connect_contacts SET created_at = NOW() - interval '2 days', status = 'opened' WHERE id = :id", { replacements: { id: old.id } });
    expect(await defaultCaptureDeps.today(ALI)).toEqual({ source: 'Expo hall', connections: 3, sent: 2, interested: 1 });
  });

  it('SC5.5 today: a source with nothing today is all zeros', async () => {
    const { defaultCaptureDeps } = await import('../../../routes/admin/connectCaptureRoutes');
    expect(await defaultCaptureDeps.today(ALI)).toEqual({ source: 'Expo hall', connections: 0, sent: 0, interested: 0 });
  });
});
