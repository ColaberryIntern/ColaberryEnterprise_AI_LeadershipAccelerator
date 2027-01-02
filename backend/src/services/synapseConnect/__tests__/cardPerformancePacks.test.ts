import { commissionHomes, funnelOver, ledgerCustomers, packRows, partnerRows, type PackInputs } from '../cardPerformancePacks';
import { leadBook, tapsBySession } from '../cardPerformanceShape';
import { shapeCardPerformance } from '../cardPerformanceReport';
import type { ContactFact, EventFact, RawCardReport, SessionFact, SourceFact } from '../cardPerformanceStore';
import type { CommissionFact, PackFact } from '../cardPerformancePackStore';

/**
 * SP2.3: the card performance "By pack" and "By partner" rows. Synthetic fixtures only (no real names, no pricing).
 * referral_profile_id (added by the partner builder) is mocked here as SourceFact.partner_profile_id.
 */
const NO_PACK = { solution_pack_id: null, pack_slug: null, partner_profile_id: null };
const base = { kind: 'standing', cost_cents: null, city: null, starts_on: null, ends_on: null };
const PACK_A: PackFact = { id: 'pk-a', slug: 'pack-alpha', industry: 'Alpha industry', status: 'live' };
const PACK_B: PackFact = { id: 'pk-b', slug: 'pack-beta', industry: 'Beta industry', status: 'live' };
const DRAFT: PackFact = { id: 'pk-d', slug: 'pack-draft', industry: 'Draft industry', status: 'draft' };
const P1 = 'a1a1a1a1-0000-4000-8000-000000000001';
const P2 = 'b2b2b2b2-0000-4000-8000-000000000002';

const CARD: SourceFact = { id: 'src-card', slug: 'printed-card', name: 'Printed card', ...base, ...NO_PACK };
const FLYER_A: SourceFact = { id: 'src-fa', slug: 'pack-alpha-flyer', name: 'Alpha flyer', ...base, ...NO_PACK, solution_pack_id: 'pk-a', pack_slug: 'pack-alpha' };
const P1_A: SourceFact = { id: 'src-p1a', slug: 'partner-pack-alpha-a1a1a1a1', name: 'Partner One (Alpha industry)', ...base, solution_pack_id: 'pk-a', pack_slug: 'pack-alpha', partner_profile_id: P1 };
const P1_B: SourceFact = { id: 'src-p1b', slug: 'partner-pack-beta-a1a1a1a1', name: 'Partner One (Beta industry)', ...base, solution_pack_id: 'pk-b', pack_slug: 'pack-beta', partner_profile_id: P1 };
const P2_A: SourceFact = { id: 'src-p2a', slug: 'partner-pack-alpha-b2b2b2b2', name: 'Partner Two (Alpha industry)', ...base, solution_pack_id: 'pk-a', pack_slug: 'pack-alpha', partner_profile_id: P2 };
const SOURCES = [CARD, FLYER_A, P1_A, P1_B, P2_A];

let n = 0;
function session(over: Partial<SessionFact> = {}): SessionFact {
  n += 1;
  return {
    id: `s${n}`, source_id: CARD.id, created_at: `2026-12-29T15:00:${String(n % 60).padStart(2, '0')}.000Z`, day: '2026-12-29', visit_count: 1,
    lead_id: null, enrollment_id: null, signed_up: false, answered: false, selected_key: null, profile_industry: null, opportunity_keys: [], ...over,
  };
}
function contact(over: Partial<ContactFact> = {}): ContactFact {
  n += 1;
  return {
    id: `c${n}`, name: 'Sample Person', title: null, company: 'Sample Co', domain: 'sample.example', status: 'captured', lead_id: null, interests: [],
    capture_method: 'card_photo', source_id: CARD.id, industry_id: null, created_at: `2026-12-29T16:00:${String(n % 60).padStart(2, '0')}.000Z`, day: '2026-12-29',
    page_sent: false, page_first_opened_at: null, card_opportunity_keys: [], ...over,
  };
}
const ev = (s: SessionFact, name: string, target: string | null): EventFact => ({ session_id: s.id, name, target });

function inputs(sessions: SessionFact[], events: EventFact[], contacts: ContactFact[] = [], cust: Map<number, number | null> = new Map()): PackInputs {
  return { sessions, contacts, taps: tapsBySession(events), book: leadBook(sessions, contacts), cust };
}

describe('funnelOver (one pack or one partner source)', () => {
  it('happy path: own-source scans, card opens, demos, shared details, leads, customers and revenue', () => {
    const flyer = session({ source_id: FLYER_A.id, visit_count: 3 });
    const fromCard = session({ source_id: CARD.id, visit_count: 4, lead_id: 7 });
    const other = session({ source_id: CARD.id });
    const partner = session({ source_id: P1_A.id, lead_id: 8 });
    const events = [
      ev(flyer, 'pack_demo_started', 'pack-alpha'), ev(fromCard, 'pack_option_open', 'pack-alpha'), ev(fromCard, 'pack_demo_started', 'pack-alpha'),
      ev(fromCard, 'pack_lead_shared', 'pack-alpha'), ev(other, 'pack_option_open', 'pack-beta'),
    ];
    const x = inputs([flyer, fromCard, other, partner], events, [contact({ source_id: FLYER_A.id })], new Map([[7, 5000], [8, null]]));
    const f = funnelOver(new Set([FLYER_A.id, P1_A.id]), 'pack-alpha', x);
    // flyer 3 + partner 1 (own sources, visit_count) + the card session that opened it (1, not its 4).
    expect(f).toEqual({ visits: 5, demos_tried: 2, contacts: 2, leads: 2, customers: 2, revenue_cents: 5000 });
  });

  it('a card visit that opened another pack, or no pack, never counts', () => {
    const s = session();
    const f = funnelOver(new Set([FLYER_A.id]), 'pack-alpha', inputs([s], [ev(s, 'pack_option_open', 'pack-beta'), ev(s, 'save_contact', null)]));
    expect(f).toEqual({ visits: 0, demos_tried: 0, contacts: 0, leads: 0, customers: 0, revenue_cents: null });
  });

  it('boundary: nothing at all is zeros, and revenue stays null (missing is never 0)', () => {
    expect(funnelOver(new Set(), 'pack-alpha', inputs([], []))).toEqual({ visits: 0, demos_tried: 0, contacts: 0, leads: 0, customers: 0, revenue_cents: null });
  });

  it('a partner funnel (no slug) counts only its own source, whatever the pack target', () => {
    const own = session({ source_id: P1_A.id });
    const card = session();
    const x = inputs([own, card], [ev(own, 'pack_demo_started', 'pack-alpha'), ev(card, 'pack_demo_started', 'pack-alpha')]);
    expect(funnelOver(new Set([P1_A.id]), null, x)).toMatchObject({ visits: 1, demos_tried: 1 });
  });
});

describe('packRows', () => {
  it('live packs always show; a draft shows only with a source or activity; ordered by leads then visits', () => {
    const s = session({ source_id: P1_B.id, lead_id: 3 });
    const rows = packRows([PACK_A, PACK_B, DRAFT], SOURCES, inputs([s], []), false);
    expect(rows.map((r) => r.pack_slug)).toEqual(['pack-beta', 'pack-alpha']);
    expect(rows[0]).toEqual({ pack_slug: 'pack-beta', industry: 'Beta industry', sources: 1, visits: 1, demos_tried: 0, contacts: 0, leads: 1, customers: 0, revenue_cents: null });
    expect(rows[1]).toMatchObject({ sources: 3, visits: 0 });
  });

  it('a draft pack with activity (a demo started from the card) shows', () => {
    const s = session();
    const rows = packRows([DRAFT], SOURCES, inputs([s], [ev(s, 'pack_demo_started', 'pack-draft')]), false);
    expect(rows).toEqual([expect.objectContaining({ pack_slug: 'pack-draft', sources: 0, visits: 1, demos_tried: 1 })]);
  });

  it('scoped to one source, a live pack with no source and no activity in scope drops out', () => {
    expect(packRows([PACK_A], [CARD], inputs([], []), true)).toEqual([]);
  });

  it('idempotent: the same facts twice give the same rows', () => {
    const s = session({ source_id: FLYER_A.id });
    const x = inputs([s], [ev(s, 'pack_demo_started', 'pack-alpha')]);
    expect(packRows([PACK_A, PACK_B], SOURCES, x, false)).toEqual(packRows([PACK_A, PACK_B], SOURCES, x, false));
  });
});

describe('commission owed', () => {
  const c = (over: Partial<CommissionFact>): CommissionFact => ({ profile_id: P1, referral_id: null, amount_cents: 1000, payment_status: 'pending', source_id: null, ...over });

  it('a ledger-recorded customer (no lead) shows as a customer on its home source; many billed months count once', () => {
    const rows = partnerRows(SOURCES, SOURCES, [], [
      c({ referral_id: 'r1', source_id: P1_B.id }), c({ referral_id: 'r1', source_id: P1_B.id, payment_status: 'paid' }),
      c({ referral_id: 'r2' }),
    ], inputs([], []));
    expect(rows.find((r) => r.source_slug === P1_B.slug)?.customers).toBe(1);
    expect(rows.find((r) => r.source_slug === P1_A.slug)?.customers).toBe(1);
    expect(rows.find((r) => r.profile_id === P2)?.customers).toBe(0);
  });

  it('boundary: rows with no referral, or for a partner with no source, add no customers', () => {
    expect([...ledgerCustomers([c({}), c({ profile_id: 'nobody', referral_id: 'r9' })], SOURCES).values()]).toEqual([]);
  });

  it('a ledger customer who also came in as a paying lead is not double counted (larger count wins)', () => {
    const s = session({ source_id: P1_A.id, lead_id: 9 });
    const x = inputs([s], [], [], new Map<number, number | null>([[9, 4990]]));
    const rows = partnerRows([P1_A], SOURCES, [], [c({ referral_id: 'r1', source_id: P1_A.id })], x);
    expect(rows[0].customers).toBe(1);
  });

  it('credits a row to the source its lead came in on, otherwise to the partner first source by slug; counted once', () => {
    const homes = commissionHomes([c({ source_id: P1_B.id, amount_cents: 300 }), c({ amount_cents: 700 })], SOURCES);
    // P1's sources by slug: partner-pack-alpha-... before partner-pack-beta-...
    expect(homes.get(P1_A.id)).toBe(700);
    expect(homes.get(P1_B.id)).toBe(300);
    expect([...homes.values()].reduce((a, b) => (a ?? 0) + (b ?? 0), 0)).toBe(1000);
  });

  it('paid and cancelled rows are recorded but not owed (0, not null); nothing recorded is null', () => {
    const rows = partnerRows(SOURCES, SOURCES, [{ profile_id: P1, name: 'Partner One' }],
      [c({ payment_status: 'paid' }), c({ payment_status: 'Cancelled', amount_cents: 50 })], inputs([], []));
    expect(rows.find((r) => r.source_slug === P1_A.slug)?.commission_owed_cents).toBe(0);
    expect(rows.find((r) => r.source_slug === P1_B.slug)?.commission_owed_cents).toBeNull();
    expect(rows.find((r) => r.profile_id === P2)?.commission_owed_cents).toBeNull();
  });

  it('a commission for a partner with no source, or a negative amount, never adds money', () => {
    const homes = commissionHomes([c({ profile_id: 'nobody' }), c({ amount_cents: -500 })], SOURCES);
    expect(homes.has('nobody')).toBe(false);
    expect(homes.get(P1_A.id)).toBe(0);
  });

  it('the home of a row does not move when the report is scoped to one source', () => {
    const rows = partnerRows([P1_B], SOURCES, [], [c({ amount_cents: 900 })], inputs([], []));
    expect(rows).toEqual([expect.objectContaining({ source_slug: P1_B.slug, commission_owed_cents: null })]);
  });
});

describe('partnerRows', () => {
  it('one row per partner source, named from the profile (falls back to the source name), ordered by leads', () => {
    const s = session({ source_id: P2_A.id, lead_id: 9 });
    const rows = partnerRows(SOURCES, SOURCES, [{ profile_id: P2, name: 'Partner Two' }], [], inputs([s], []));
    expect(rows.map((r) => [r.name, r.pack_slug, r.leads])).toEqual([
      ['Partner Two', 'pack-alpha', 1], ['Partner One (Alpha industry)', 'pack-alpha', 0], ['Partner One (Beta industry)', 'pack-beta', 0],
    ]);
  });
  it('boundary: no partner sources is an empty list', () => {
    expect(partnerRows([CARD, FLYER_A], SOURCES, [], [], inputs([], []))).toEqual([]);
  });
});

describe('the whole report (exclusions apply to the new rows)', () => {
  const raw = (over: Partial<RawCardReport>): RawCardReport => ({
    window: { previous_from: '2026-12-17', from: '2026-12-24', today: '2026-12-30' }, sessions: [], events: [], contacts: [], sources: SOURCES,
    customers: [], packs: [PACK_A], partners: [], commissions: [], internalSessions: 0, scannerSessions: 0, ...over,
  });
  const NOW = new Date('2026-12-30T18:00:00Z');

  it('an internal-domain contact on a partner source and a previous-window scan are left out of pack and partner rows', () => {
    const r = shapeCardPerformance(raw({
      sessions: [session({ source_id: P1_A.id, day: '2026-12-20', created_at: '2026-12-20T15:00:00.000Z' })],
      contacts: [contact({ source_id: P1_A.id, domain: 'colaberry.com' }), contact({ source_id: P1_A.id })],
    }), 7, NOW);
    expect(r.packs[0]).toMatchObject({ pack_slug: 'pack-alpha', visits: 0, contacts: 1 });
    expect(r.partners.find((p) => p.source_slug === P1_A.slug)).toMatchObject({ visits: 0, contacts: 1 });
    expect(r.excluded.internal_contacts).toBe(1);
  });

  it('source rows carry the pack and partner columns; the commission definition is stated', () => {
    const r = shapeCardPerformance(raw({}), 7, NOW);
    expect(r.sources.find((s) => s.slug === P1_A.slug)).toMatchObject({ pack_slug: 'pack-alpha', partner_profile_id: P1 });
    expect(r.sources.find((s) => s.slug === CARD.slug)).toMatchObject({ pack_slug: null, partner_profile_id: null });
    expect(r.definitions.commission).toMatch(/10% of the monthly fee/);
    expect(r.definitions.commission).not.toMatch(/\u2014|free/i);
  });
});
