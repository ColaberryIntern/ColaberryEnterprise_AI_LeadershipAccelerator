/**
 * Card performance integration tier: the REAL session store (startOrResume's atomic resume) and the REAL report store
 * (every SQL statement in cardPerformanceStore.ts, inside its read-only transaction) against Postgres.
 *
 * - startOrResume: a new visit is outside, a resume counts the visit, an admin resume marks it internal, and a later
 *   outside resume never un-flags it; the same id again is the same row (only the counter moves).
 * - cardPerformance: happy path, empty window, internal sessions and internal-domain contacts excluded (and counted),
 *   customers and revenue from paid app checkouts only, the previous window, the source scope, and the cost write.
 *
 * Synapse Connect tables come from SYNAPSE_CONNECT_SCHEMA_STATEMENTS (the DDL boot runs); enrollments and subscriptions
 * from their models. With no DATABASE_URL it SKIPS and says so. Never point it at production: it creates and truncates.
 */
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[cardPerformance.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the card report is right unless it ran.');
}

describeIfDb('card performance against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let svc: typeof import('../cardPerformance');
  let sessions: typeof import('../connectSessionService');
  const CARD = '0f1e0000-0000-4000-8000-0000000000a1';
  const LI = '0f1e0000-0000-4000-8000-0000000000a2';
  const CID = '7c0e0000-0000-4000-8000-000000000001';

  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      const literal = def.defaultValue !== undefined && ['string', 'number', 'boolean'].includes(typeof def.defaultValue);
      attrs[String(def.field ?? key)] = { type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, ...(literal ? { defaultValue: def.defaultValue } : {}) };
    }
    await sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never);
  }

  const q = async <T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> =>
    (await sequelize.query(sql, { replacements }))[0] as T[];

  let n = 0;
  async function visit(o: { source?: string; internal?: boolean; scanner?: boolean; key?: string | null; lead?: number | null; ago?: string; answer?: string | null; enrollment?: string | null } = {}): Promise<string> {
    n += 1;
    const id = `5e550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await q(`INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, answer_text, lead_id, enrollment_id, is_internal, is_scanner, client_key, created_at, updated_at, opportunities, selected_key)
      VALUES (:id, :s, :c, :a, :lead, :enr, :internal, :scanner, :key, NOW() - CAST(:ago AS interval), NOW(), :opps::jsonb, :sel)`, {
      id, s: o.source ?? CARD, c: CID, a: o.answer ?? null, lead: o.lead ?? null, enr: o.enrollment ?? null, internal: o.internal ?? false,
      scanner: o.scanner ?? false, key: o.key ?? null, ago: o.ago ?? '1 minute',
      opps: JSON.stringify([{ rank: 1, key: 'construction.change_order_capture', title: 'Change order capture' }, { rank: 2, key: null, title: 'Custom' }]),
      sel: 'construction.change_order_capture',
    });
    return id;
  }
  async function contact(o: { email: string; lead?: number | null; method?: string; industry?: string | null }): Promise<void> {
    n += 1;
    await q(`INSERT INTO connect_contacts (capture_id, field_lead_source_id, capture_method, correlation_id, name, email, lead_id, industry_id, status, created_at, updated_at)
      VALUES (:cap, :s, :m, :c, 'Dana Reyes', :e, :lead, :ind, 'captured', NOW(), NOW())`, {
      cap: `cap-${n}`, s: CARD, m: o.method ?? 'card_photo', c: CID, e: o.email, lead: o.lead ?? null, ind: o.industry ?? null,
    });
  }
  async function tap(session: string, seq: number, name: string, target: string | null = null): Promise<void> {
    await q('INSERT INTO connect_events (session_id, seq, name, target, correlation_id) VALUES (:s, :seq, :n, :t, :c)', { s: session, seq, n: name, t: target, c: CID });
  }
  async function enrollment(o: { lead: number; paid: boolean; psid: string | null; amount: number | null; mode?: 'test' | 'live' }): Promise<void> {
    n += 1;
    await q(`INSERT INTO enrollments (id, full_name, email, company, payment_status, payment_method, status, paysimple_payment_id, amount_paid, lead_id, payment_mode, created_at)
      VALUES (gen_random_uuid(), 'Dana Reyes', :e, 'Brightline', :ps, 'credit_card', 'active', :psid, :amt, :lead, :mode, NOW())`, {
      e: `dana${n}@example.com`, ps: o.paid ? 'paid' : 'pending', psid: o.psid, amt: o.amount, lead: o.lead, mode: o.mode ?? 'live',
    });
  }
  const report = (days: 7 | 30 | 90 = 7, source: string | null = null) => svc.cardPerformance({ days, source });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    svc = await import('../cardPerformance');
    sessions = await import('../connectSessionService');
    const { SYNAPSE_CONNECT_SCHEMA_STATEMENTS } = await import('../../../db/ensureSynapseConnectSchema');
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    for (const sql of SYNAPSE_CONNECT_SCHEMA_STATEMENTS) await sequelize.query(sql);
    const Enrollment = (await import('../../../models/Enrollment')).default as unknown as ModelStatic<Model>;
    const Subscription = (await import('../../../models/Subscription')).default as unknown as ModelStatic<Model>;
    await createFromModel(Enrollment);
    await createFromModel(Subscription);
    await q(`INSERT INTO field_lead_sources (id, slug, code, name, kind, is_default, is_active) VALUES
      (:card, 'printed-card', 'card', 'Printed business card', 'standing', true, false),
      (:li, 'linkedin', 'li', 'LinkedIn', 'standing', false, true)`, { card: CARD, li: LI });
  });

  afterAll(async () => { await sequelize.close(); });

  beforeEach(async () => {
    await q('TRUNCATE connect_events, connect_cards, connect_contacts, connect_sessions, enrollments, subscriptions CASCADE');
    await q('UPDATE field_lead_sources SET cost_cents = NULL');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('startOrResume (internal flag and visit count)', () => {
    const deps = () => ({ sessions: sessions.sequelizeSessionStore, sources: { store: { findDefault: async () => null } as never, now: () => new Date(), code: () => '' } });

    it('resume counts the visit, an admin resume marks it internal, an outside resume never un-flags it; same id, one row', async () => {
      const id = await visit();
      const read = async () => (await q<{ is_internal: boolean; visit_count: number; last_seen_at: Date | null }>('SELECT is_internal, visit_count, last_seen_at FROM connect_sessions WHERE id = :id', { id }))[0];
      expect(await read()).toMatchObject({ is_internal: false, visit_count: 1 });
      const a = await sessions.startOrResume({ sessionId: id, correlationId: CID, internal: false }, deps());
      expect(a).toMatchObject({ resumed: true, session: { id, is_internal: false, visit_count: 2 } });
      expect((await read()).last_seen_at).not.toBeNull();
      const b = await sessions.startOrResume({ sessionId: id.toUpperCase(), correlationId: CID, internal: true }, deps());
      expect(b.session).toMatchObject({ id, is_internal: true, visit_count: 3 });
      const c = await sessions.startOrResume({ sessionId: id, correlationId: CID, internal: false }, deps());
      expect(c.session).toMatchObject({ id, is_internal: true, visit_count: 4 });
      expect((await q<{ n: number }>('SELECT COUNT(*)::int AS n FROM connect_sessions'))[0].n).toBe(1);
    });

    it('a new visit stores the internal flag it was opened with', async () => {
      const store = sessions.sequelizeSessionStore;
      const mine = await store.insert({ field_lead_source_id: CARD, correlation_id: CID, is_internal: true });
      const theirs = await store.insert({ field_lead_source_id: CARD, correlation_id: CID });
      expect([mine.is_internal, mine.visit_count, theirs.is_internal]).toEqual([true, 1, false]);
    });
  });

  describe('cardPerformance', () => {
    it('empty window: zeros, nulls for missing money, every day present', async () => {
      const r = await report(7);
      expect(r.kpis).toMatchObject({ visits: 0, leads: 0, customers: 0, revenue_cents: null, lead_rate_pct: null });
      expect(r.visits_per_day).toHaveLength(7);
      expect(r.excluded).toEqual({ internal_sessions: 0, scanner_sessions: 0, internal_contacts: 0 });
    });

    it('SP2.3: a pack source carries its pack slug, the pack row counts its scans and card demos, and an internal visit is left out', async () => {
      const PACK = '0f1e0000-0000-4000-8000-0000000000b1';
      const FLYER = '0f1e0000-0000-4000-8000-0000000000a3';
      await q(`INSERT INTO solution_packs (id, slug, industry, status) VALUES (:id, 'sample-pack', 'Sample industry', 'live')`, { id: PACK });
      await q(`INSERT INTO field_lead_sources (id, slug, code, name, kind, is_default, is_active, solution_pack_id)
        VALUES (:id, 'sample-pack-flyer', 'spf', 'Sample flyer', 'standing', false, true, :pack)`, { id: FLYER, pack: PACK });
      try {
        const scan = await visit({ source: FLYER });
        await tap(scan, 1, 'pack_demo_started', 'sample-pack');
        const fromCard = await visit();
        await tap(fromCard, 1, 'pack_option_open', 'sample-pack');
        const mine = await visit({ source: FLYER, internal: true });
        await tap(mine, 1, 'pack_demo_started', 'sample-pack');
        const r = await report(7);
        expect(r.sources.find((s) => s.slug === 'sample-pack-flyer')).toMatchObject({ pack_slug: 'sample-pack', partner_profile_id: null, visits: 1 });
        expect(r.packs).toEqual([expect.objectContaining({ pack_slug: 'sample-pack', industry: 'Sample industry', sources: 1, visits: 2, demos_tried: 1 })]);
        expect(r.partners).toEqual([]);
      } finally {
        await q('TRUNCATE connect_events, connect_sessions CASCADE');
        await q('DELETE FROM field_lead_sources WHERE id = :id', { id: FLYER });
        await q('DELETE FROM solution_packs WHERE id = :id', { id: PACK });
      }
    });

    it('SP2.4: a partner code with a customer recorded by the REAL ledger shows its visit, demo and commission owed', async () => {
      // The referral tables come from their Sequelize models, so a query that names a column they do not have fails
      // here (production hit "column e.created_at does not exist" on the first partner code, 2026-12-31).
      const models = ['AlumniReferralProfile', 'AlumniReferral', 'ReferralActivityEvent', 'ReferralCommission'];
      for (const m of models) await createFromModel((await import(`../../../models/${m}`)).default as unknown as ModelStatic<Model>);
      const { recordCustomer } = await import('../../solutionPacks/partners/partnerLedger');
      const { sequelizeLedgerStore } = await import('../../solutionPacks/partners/partnerLedgerStore');
      const { sequelizeLeadSourceStore } = await import('../leadSourceStore');
      const { sequelizePackStore } = await import('../../solutionPacks/packStore');
      const PACK = '0f1e0000-0000-4000-8000-0000000000b2';
      const CODE = '0f1e0000-0000-4000-8000-0000000000a4';
      const PROFILE = '0f1e0000-0000-4000-8000-0000000000c1';
      await q(`INSERT INTO solution_packs (id, slug, industry, status) VALUES (:id, 'sample-pack-two', 'Sample industry', 'live')`, { id: PACK });
      await q(`INSERT INTO alumni_referral_profiles (id, alumni_email, alumni_name, status, total_referrals, total_earnings, created_at, updated_at)
        VALUES (:id, 'partner@example.com', 'Sample Partner', 'active', 0, 0, NOW(), NOW())`, { id: PROFILE });
      await q(`INSERT INTO field_lead_sources (id, slug, code, name, kind, is_default, is_active, solution_pack_id, referral_profile_id)
        VALUES (:id, 'partner-sample-pack-two-0f1e0000', 'ptn', 'Sample Partner (Sample industry)', 'standing', false, true, :pack, :profile)`,
      { id: CODE, pack: PACK, profile: PROFILE });
      try {
        const scan = await visit({ source: CODE });
        await tap(scan, 1, 'pack_demo_started', 'sample-pack-two');
        await visit({ source: CODE, scanner: true });
        // The pack row here is bare (no content), and the real pack store refuses one that does not match the full pack
        // contract; the ledger only reads the pack's id and slug, so that one lookup is stubbed. Ledger, sources and SQL are real.
        const packs = { findById: async (id: string) => (id === PACK ? { id: PACK, slug: 'sample-pack-two', industry: 'Sample industry' } : null) } as unknown as typeof sequelizePackStore;
        const deps = { ledger: sequelizeLedgerStore, sources: sequelizeLeadSourceStore, packs };
        const input = { source_id: CODE, customer_name: 'Sample Customer', contact_email: 'customer@example.com', monthly_fee_cents: 49900, months_billed: 2 };
        expect((await recordCustomer(input, deps)).added).toBe(2);
        expect((await recordCustomer(input, deps)).added).toBe(0);
        const r = await report(7);
        expect(r.sources.find((s) => s.source_id === CODE)).toMatchObject({ pack_slug: 'sample-pack-two', partner_profile_id: PROFILE, visits: 1 });
        expect(r.partners).toEqual([expect.objectContaining({
          profile_id: PROFILE, name: 'Sample Partner', pack_slug: 'sample-pack-two', visits: 1, demos_tried: 1, customers: expect.any(Number), commission_owed_cents: 9980,
        })]);
      } finally {
        await q('TRUNCATE connect_events, connect_sessions CASCADE');
        for (const t of ['referral_commissions', 'referral_activity_events', 'alumni_referrals', 'alumni_referral_profiles']) await q(`DROP TABLE IF EXISTS ${t} CASCADE`);
        await q('DELETE FROM field_lead_sources WHERE id = :id', { id: CODE });
        await q('DELETE FROM solution_packs WHERE id = :id', { id: PACK });
      }
    });

    it('happy path: outside visits only, leads de-duplicated, paid app checkouts as customers and revenue', async () => {
      const s1 = await visit({ lead: 101, answer: 'We run a construction company.' });
      await tap(s1, 1, 'save_contact');
      await tap(s1, 2, 'opportunity_open', 'construction.change_order_capture');
      await tap(s1, 3, 'sheet_close');
      await visit({ source: LI });
      const ours = await visit({ internal: true, lead: 999 });
      await tap(ours, 1, 'save_contact');
      await contact({ email: 'dana@brightline.example', lead: 101, method: 'exchange', industry: 'construction' });
      await contact({ email: 'lee@harbor.example', lead: 102 });
      await contact({ email: 'test@colaberry.com', lead: 103 });
      await enrollment({ lead: 101, paid: true, psid: 'ps-1', amount: 149 });
      await enrollment({ lead: 102, paid: true, psid: null, amount: 199 }); // no app payment id: not a customer
      await enrollment({ lead: 103, paid: true, psid: 'ps-3', amount: 999 }); // internal contact's lead: never counted
      await enrollment({ lead: 101, paid: true, psid: 'ps-t', amount: 5000, mode: 'test' }); // test mode: never counted

      const r = await report(7);
      expect(r.kpis).toMatchObject({ visits: 2, unique_devices: 2, engaged: 1, leads: 2, leads_from_card: 1, leads_scanned: 1, customers: 1, revenue_cents: 14900, lead_to_customer_pct: 50 });
      expect(r.excluded).toEqual({ internal_sessions: 1, scanner_sessions: 0, internal_contacts: 1 });
      expect(r.top_actions).toEqual([{ label: "Saved Ali's contact", count: 1 }, { label: 'Opened an AI idea for their business', count: 1 }]);
      expect(r.ideas[0]).toMatchObject({ key: 'construction.change_order_capture', label: 'Change order capture (Construction)', shown: 2, opened: 1 });
      expect(r.industries[0]).toMatchObject({ key: 'construction', label: 'Construction' });
      expect(r.sources.find((s) => s.slug === 'linkedin')).toMatchObject({ visits: 1, leads: 0 });
      expect(r.contacts.map((c) => c.is_customer).sort()).toEqual([false, true]);
      expect(JSON.stringify(r)).not.toContain('colaberry.com');
    });

    it('an internal session never counts, whatever it did', async () => {
      const ours = await visit({ internal: true, lead: 500 });
      await tap(ours, 1, 'answer_sent');
      const r = await report(7);
      expect(r.kpis).toMatchObject({ visits: 0, engaged: 0, leads: 0 });
      expect(r.funnel.every((f) => f.count === 0)).toBe(true);
      expect(r.latest_visits).toEqual([]);
      expect(r.excluded.internal_sessions).toBe(1);
    });

    it('the previous window feeds kpi_changes only', async () => {
      await visit();
      await visit({ ago: '8 days' });
      await visit({ ago: '9 days' });
      const r = await report(7);
      expect(r.kpis.visits).toBe(1);
      expect(r.kpi_changes.visits).toEqual({ previous: 2, change_pct: -50, direction: 'down' });
    });

    it('source scope reads that source only; an unknown slug throws UnknownSource', async () => {
      await visit();
      await visit({ source: LI });
      const r = await report(7, 'linkedin');
      expect(r.kpis.visits).toBe(1);
      expect(r.sources.map((s) => s.slug)).toEqual(['linkedin']);
      await expect(report(7, 'nope')).rejects.toMatchObject({ errorClass: 'UnknownSource' });
    });

    it('cost: set twice is the same end state, feeds ROI, and an unknown source is false', async () => {
      await visit({ lead: 101 });
      await enrollment({ lead: 101, paid: true, psid: 'ps-1', amount: 149 });
      expect(await svc.setSourceCost(CARD, 5000)).toBe(true);
      expect(await svc.setSourceCost(CARD, 5000)).toBe(true);
      expect(await svc.setSourceCost('0f1e0000-0000-4000-8000-0000000000ff', 5000)).toBe(false);
      const r = await report(7);
      expect(r.sources.find((s) => s.slug === 'printed-card')).toMatchObject({ cost_cents: 5000, revenue_cents: 14900, roi: 2, roi_status: 'ok' });
    });

    it('scanner sessions never count, whatever they did, and are counted once in excluded (internal wins)', async () => {
      await visit();
      const bot = await visit({ scanner: true, lead: 700 });
      await tap(bot, 1, 'save_contact');
      await visit({ scanner: true, source: LI });
      await visit({ scanner: true, internal: true });
      await visit({ scanner: true, ago: '9 days' }); // previous window: neither a fact nor in the current count
      const r = await report(7);
      expect(r.kpis).toMatchObject({ visits: 1, engaged: 0, leads: 0 });
      expect(r.kpi_changes.visits.previous).toBe(0);
      expect(r.top_actions).toEqual([]);
      expect(r.excluded).toEqual({ internal_sessions: 1, scanner_sessions: 2, internal_contacts: 0 });
      expect((await report(7, 'linkedin')).excluded.scanner_sessions).toBe(1);
    });
  });

  describe('scanner burst (BURST_SQL through the real session store)', () => {
    const store = () => sessions.sequelizeSessionStore;
    const flags = async () => (await q<{ id: string; is_scanner: boolean }>('SELECT id::text AS id, is_scanner FROM connect_sessions ORDER BY created_at, id'));

    it('two sources from one key within 10s: both marked; a second run marks nothing (idempotent)', async () => {
      await visit({ key: 'k1', ago: '3 seconds' });
      const b = await visit({ key: 'k1', source: LI, ago: '1 second' });
      expect((await store().markScannerBurst(b, 'k1')).length).toBe(2);
      expect((await flags()).every((f) => f.is_scanner)).toBe(true);
      expect(await store().markScannerBurst(b, 'k1')).toEqual([]);
    });

    it('same source twice, 11s apart, another key, or an internal session: nothing is marked', async () => {
      await visit({ key: 'k1', ago: '2 seconds' });
      const same = await visit({ key: 'k1', ago: '1 second' });
      expect(await store().markScannerBurst(same, 'k1')).toEqual([]);
      await q('TRUNCATE connect_sessions CASCADE');
      await visit({ key: 'k1', ago: '12 seconds' });
      const late = await visit({ key: 'k1', source: LI, ago: '1 second' });
      expect(await store().markScannerBurst(late, 'k1')).toEqual([]);
      await q('TRUNCATE connect_sessions CASCADE');
      await visit({ key: 'k2', ago: '2 seconds' });
      const other = await visit({ key: 'k1', source: LI, ago: '1 second' });
      expect(await store().markScannerBurst(other, 'k1')).toEqual([]);
      await q('TRUNCATE connect_sessions CASCADE');
      await visit({ key: 'k1', internal: true, ago: '2 seconds' });
      const afterOurs = await visit({ key: 'k1', source: LI, ago: '1 second' });
      expect(await store().markScannerBurst(afterOurs, 'k1')).toEqual([]);
      expect((await flags()).some((f) => f.is_scanner)).toBe(false);
    });

    it('insert stores the key and the bot flag; startOrResume runs detection for a new session', async () => {
      const deps = { sessions: store(), sources: { store: { findByCode: async () => null, findDefault: async () => ({ id: CARD, is_default: true, is_active: false, ends_on: null }) } as never, now: () => new Date(), code: () => '' } };
      const bot = await sessions.startOrResume({ correlationId: CID, internal: false, clientKey: 'k9', userAgent: 'curl/8.4.0' }, deps);
      expect(bot.session.is_scanner).toBe(true);
      const row = (await q<{ client_key: string; is_scanner: boolean }>('SELECT client_key, is_scanner FROM connect_sessions WHERE id = :id', { id: bot.session.id }))[0];
      expect(row).toEqual({ client_key: 'k9', is_scanner: true });
    });
  });

  describe('scanner backfill (the real SQL, one transaction)', () => {
    let backfill: typeof import('../scannerBackfill');
    beforeAll(async () => { backfill = await import('../scannerBackfill'); });

    async function seedHistory(): Promise<Record<string, string>> {
      const ids: Record<string, string> = {};
      ids.sig = await visit({ ago: '2 days' });
      ids.li = await visit({ source: LI, ago: '2 days' });
      ids.person = await visit({ ago: '2 days' });
      await tap(ids.person, 1, 'save_contact');
      ids.lead = await visit({ source: LI, ago: '2 days', lead: 42 });
      ids.alone = await visit({ ago: '1 day' });
      const hand = backfill.HAND_MARKED_SCANNER_IDS[0];
      await q(`INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, is_internal, created_at, updated_at)
        VALUES (:id, :s, :c, true, NOW() - interval '3 days', NOW())`, { id: hand, s: CARD, c: CID });
      ids.hand = hand;
      return ids;
    }
    const state = async () => q<{ id: string; is_internal: boolean; is_scanner: boolean }>('SELECT id::text AS id, is_internal, is_scanner FROM connect_sessions ORDER BY id');

    it('dry run writes nothing and reports what apply writes; apply marks the burst and moves the hand-marked; rerun = 0', async () => {
      const ids = await seedHistory();
      const before = await state();
      const dry = await backfill.runScannerBackfill(false);
      expect(await state()).toEqual(before);
      expect(dry.moved).toEqual([ids.hand]);
      expect(dry.marked.sort()).toEqual([ids.sig, ids.li].sort());

      const applied = await backfill.runScannerBackfill(true);
      expect({ moved: applied.moved, marked: applied.marked.sort() }).toEqual({ moved: dry.moved, marked: dry.marked.sort() });
      const by = new Map((await state()).map((s) => [s.id, s]));
      expect(by.get(ids.sig)?.is_scanner).toBe(true);
      expect(by.get(ids.li)?.is_scanner).toBe(true);
      expect(by.get(ids.person)?.is_scanner).toBe(false);
      expect(by.get(ids.lead)?.is_scanner).toBe(false);
      expect(by.get(ids.alone)?.is_scanner).toBe(false);
      expect(by.get(ids.hand)).toMatchObject({ is_internal: false, is_scanner: true });

      const again = await backfill.runScannerBackfill(true);
      expect([again.moved.length, again.marked.length]).toEqual([0, 0]);
    });
  });
});
