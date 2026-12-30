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
  async function visit(o: { source?: string; internal?: boolean; lead?: number | null; ago?: string; answer?: string | null; enrollment?: string | null } = {}): Promise<string> {
    n += 1;
    const id = `5e550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await q(`INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, answer_text, lead_id, enrollment_id, is_internal, created_at, updated_at, opportunities, selected_key)
      VALUES (:id, :s, :c, :a, :lead, :enr, :internal, NOW() - CAST(:ago AS interval), NOW(), :opps::jsonb, :sel)`, {
      id, s: o.source ?? CARD, c: CID, a: o.answer ?? null, lead: o.lead ?? null, enr: o.enrollment ?? null, internal: o.internal ?? false, ago: o.ago ?? '1 minute',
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
      expect(r.excluded).toEqual({ internal_sessions: 0, internal_contacts: 0 });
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
      expect(r.excluded).toEqual({ internal_sessions: 1, internal_contacts: 1 });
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
  });
});
