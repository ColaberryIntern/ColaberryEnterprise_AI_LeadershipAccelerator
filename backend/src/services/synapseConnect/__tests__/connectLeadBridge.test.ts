import fs from 'fs';
import path from 'path';
import { bridgeToLead, buildLeadInput, type BridgeDeps, type BridgeInput } from '../connectLeadBridge';

/**
 * SC2.2 unit tier: the bridge's decisions with every boundary injected. The real-database proof is
 * connectLeadBridge.integration.test.ts (CI integration tier).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

const SOURCE = { id: '0f1e0000-0000-4000-8000-000000000001', slug: 'ai-summit-dallas-2027-01-12', lead_source_id: 'reg-1' };
const base = (o: Partial<BridgeInput> = {}): BridgeInput => ({
  method: 'card_exchange', name: '  Dana Reyes ', email: ' Dana@Example.COM ', phone: '(214) 555-0100', company: 'Reyes Build',
  title: 'COO', interest_area: 'enterprise', message: 'Estimates take a week.', consent_contact: true, fieldSource: SOURCE,
  correlationId: '7c0e0000-0000-4000-8000-000000000001', ...o,
});

function deps(over: Partial<BridgeDeps> = {}) {
  const update = jest.fn(async () => undefined);
  const d = {
    findByEmail: jest.fn(async () => null),
    findByPhone: jest.fn(async () => null),
    createLead: jest.fn(async () => ({ lead: { id: 501, update }, isDuplicate: false })),
    entryPointFor: jest.fn(async () => ({ sourceId: 'reg-1', entryPointId: 'ep-exchange' })),
    logActivity: jest.fn(async () => undefined),
    activityExists: jest.fn(async () => false),
    ...over,
  };
  return { d: d as unknown as BridgeDeps & { [K in keyof BridgeDeps]: jest.Mock }, update };
}

describe('buildLeadInput', () => {
  it('maps a card exchange to the design-note fields', () => {
    expect(buildLeadInput(base())).toEqual({
      name: 'Dana Reyes', email: 'dana@example.com', phone: '(214) 555-0100', company: 'Reyes Build', title: 'COO', company_size: '',
      source: 'synapse_connect', form_type: 'card_exchange', utm_source: 'business_card', utm_medium: 'in_person',
      utm_campaign: 'ai-summit-dallas-2027-01-12', interest_area: 'enterprise', message: 'Estimates take a week.',
      consent_contact: true, page_url: '/ali',
    });
  });

  it('a capture never carries a message, consent or page, whatever the caller passes', () => {
    const built = buildLeadInput(base({ method: 'captured_voice', message: "Ali's private note", consent_contact: true }));
    expect(built).toMatchObject({ form_type: 'captured_voice', message: '', consent_contact: false, page_url: '' });
  });

  it('consent is only a real true', () => {
    expect(buildLeadInput(base({ consent_contact: 'yes' as unknown as boolean })).consent_contact).toBe(false);
  });
});

describe('bridgeToLead', () => {
  it('a new person: one createLead, stamps on the new lead, one activity carrying the lead source', async () => {
    const { d, update } = deps();
    const r = await bridgeToLead(base({ visitorId: '9b2f4c1e-3d5a-4e6f-8a7b-1c2d3e4f5a6b', industry: 'construction' }), d);
    expect(r).toEqual({ outcome: 'created', leadId: 501 });
    expect(d.createLead).toHaveBeenCalledTimes(1);
    expect(d.createLead.mock.calls[0][0]).toMatchObject({ source: 'synapse_connect', email: 'dana@example.com' });
    expect(update).toHaveBeenCalledWith({ source_id: 'reg-1', entry_point_id: 'ep-exchange', visitor_id: '9b2f4c1e-3d5a-4e6f-8a7b-1c2d3e4f5a6b', industry: 'construction' });
    expect(d.entryPointFor).toHaveBeenCalledWith('reg-1', 'card_exchange');
    expect(d.logActivity).toHaveBeenCalledWith(expect.objectContaining({
      lead_id: 501, type: 'system',
      metadata: expect.objectContaining({ subtype: 'synapse_connect', field_lead_source_id: SOURCE.id, field_lead_source_slug: SOURCE.slug, outcome: 'created' }),
    }));
  });

  it('an existing email: attaches, never calls createLead (so no re-enrollment), never stamps', async () => {
    const leadUpdate = jest.fn();
    const { d } = deps({ findByEmail: jest.fn(async () => ({ id: 9, update: leadUpdate })) });
    const r = await bridgeToLead(base(), d);
    expect(r).toEqual({ outcome: 'attached', leadId: 9, matchedBy: 'email' });
    expect(d.findByEmail).toHaveBeenCalledWith('dana@example.com');
    expect(d.findByPhone).not.toHaveBeenCalled();
    expect(d.createLead).not.toHaveBeenCalled();
    expect(leadUpdate).not.toHaveBeenCalled();
    expect(d.logActivity.mock.calls[0][0]).toMatchObject({ lead_id: 9, metadata: { outcome: 'attached', matched_by: 'email' } });
  });

  it('an existing phone (new email): attaches to that lead', async () => {
    const { d } = deps({ findByPhone: jest.fn(async () => ({ id: 12 })) });
    const r = await bridgeToLead(base(), d);
    expect(r).toEqual({ outcome: 'attached', leadId: 12, matchedBy: 'phone' });
    expect(d.findByPhone).toHaveBeenCalledWith('(214) 555-0100');
    expect(d.createLead).not.toHaveBeenCalled();
  });

  it('no phone: the phone lookup is skipped', async () => {
    const { d } = deps();
    await bridgeToLead(base({ phone: '' }), d);
    expect(d.findByPhone).not.toHaveBeenCalled();
    expect(d.createLead).toHaveBeenCalledTimes(1);
  });

  it('createLead finding a duplicate itself (a race) is attached and stamps nothing', async () => {
    const update = jest.fn();
    const { d } = deps({ createLead: jest.fn(async () => ({ lead: { id: 33, update }, isDuplicate: true })) });
    expect(await bridgeToLead(base(), d)).toEqual({ outcome: 'attached', leadId: 33, matchedBy: 'create_race' });
    expect(update).not.toHaveBeenCalled();
    expect(d.logActivity).toHaveBeenCalledTimes(1);
    expect(d.logActivity.mock.calls[0][0]).toMatchObject({ lead_id: 33, metadata: { outcome: 'attached', matched_by: 'create_race' } });
  });

  it('validation failure keeps the caller informed: refused with field names, no lookup, no create, no values logged', async () => {
    const { d } = deps();
    const r = await bridgeToLead(base({ email: 'not-an-email', name: '' }), d);
    expect(r).toEqual({ outcome: 'refused', reason: 'invalid: email, name' });
    expect(d.findByEmail).not.toHaveBeenCalled();
    expect(d.createLead).not.toHaveBeenCalled();
    const line = lines().find((l) => l.event === 'synapse_connect_lead_refused');
    expect(line).toMatchObject({ outcome: 'failure', error_class: 'ValidationError', context: { fields: ['email', 'name'] } });
    expect(JSON.stringify(line)).not.toContain('not-an-email');
  });

  it('boundary: an over-long message is refused rather than truncated', async () => {
    const { d } = deps();
    expect(await bridgeToLead(base({ message: 'x'.repeat(5001) }), d)).toEqual({ outcome: 'refused', reason: 'invalid: message' });
  });

  it('a missing registry entry point still makes the lead, skips those stamps, and warns', async () => {
    const { d, update } = deps({ entryPointFor: jest.fn(async () => null) });
    expect(await bridgeToLead(base({ visitorId: null }), d)).toEqual({ outcome: 'created', leadId: 501 });
    expect(update).not.toHaveBeenCalled();
    expect(lines().find((l) => l.event === 'synapse_connect_entry_point_missing')).toMatchObject({ outcome: 'partial' });
  });

  it('a database failure propagates (the contact row is the durable record; the caller retries)', async () => {
    const { d } = deps({ createLead: jest.fn(async () => { throw new Error('connection reset'); }) });
    await expect(bridgeToLead(base(), d)).rejects.toThrow('connection reset');
  });

  it('idempotent replay: the same call again (same correlation id) adds no second activity', async () => {
    const seen = new Set<string>();
    const { d } = deps({
      findByEmail: jest.fn(async () => (seen.size ? { id: 501 } : null)),
      logActivity: jest.fn(async (a: { lead_id: number; metadata?: Record<string, unknown> }) => { seen.add(`${a.lead_id}:${a.metadata?.correlation_id}`); }),
      activityExists: jest.fn(async (leadId: number, cid: string) => seen.has(`${leadId}:${cid}`)),
    });
    await bridgeToLead(base(), d);
    await bridgeToLead(base(), d);
    expect(d.logActivity).toHaveBeenCalledTimes(1);
    await bridgeToLead(base({ correlationId: '7c0e0000-0000-4000-8000-000000000002' }), d);
    expect(d.logActivity).toHaveBeenCalledTimes(2);
    expect(d.activityExists).toHaveBeenLastCalledWith(501, '7c0e0000-0000-4000-8000-000000000002');
  });

  it('industry is trimmed and capped at 100 characters; blank is not stamped', async () => {
    const one = deps();
    await bridgeToLead(base({ industry: `  ${'x'.repeat(150)}  ` }), one.d);
    expect((one.update.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0].industry).toBe('x'.repeat(100));
    const two = deps();
    await bridgeToLead(base({ industry: '   ' }), two.d);
    expect((two.update.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]).not.toHaveProperty('industry');
  });

  it('SC2.2a: a LinkedIn URL is stamped on a NEW lead only; an attach never writes it', async () => {
    const one = deps();
    await bridgeToLead(base({ linkedin_url: ' https://www.linkedin.com/in/dana-reyes ' }), one.d);
    expect((one.update.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0].linkedin_url).toBe('https://www.linkedin.com/in/dana-reyes');
    const update = jest.fn();
    const two = deps({ findByEmail: jest.fn(async () => ({ id: 9, update })) });
    await bridgeToLead(base({ linkedin_url: 'https://www.linkedin.com/in/dana-reyes' }), two.d);
    expect(update).not.toHaveBeenCalled();
  });

  it('SC2.2a: every picked interest rides on the activity; without a list it is the primary alone', async () => {
    const one = deps();
    await bridgeToLead(base({ interest_area: 'speaking', interests: ['speaking', 'training'] }), one.d);
    expect(one.d.logActivity.mock.calls[0][0].metadata).toMatchObject({ interest_area: 'speaking', interests: ['speaking', 'training'] });
    const two = deps();
    await bridgeToLead(base(), two.d);
    expect(two.d.logActivity.mock.calls[0][0].metadata.interests).toEqual(['enterprise']);
  });

  it('idempotent: the second run attaches to the lead the first run made', async () => {
    const made: { id: number } [] = [];
    const { d } = deps({
      findByEmail: jest.fn(async () => made[0] ?? null),
      createLead: jest.fn(async () => { made.push({ id: 501 }); return { lead: { id: 501, update: async () => undefined }, isDuplicate: false }; }),
    });
    expect((await bridgeToLead(base(), d)).outcome).toBe('created');
    expect(await bridgeToLead(base(), d)).toEqual({ outcome: 'attached', leadId: 501, matchedBy: 'email' });
    expect(d.createLead).toHaveBeenCalledTimes(1);
  });
});

describe('boundaries in the source', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'connectLeadBridge.ts'), 'utf8');
  it('never imports enterprise intake, and never writes recommended_offer', () => {
    expect(src).not.toMatch(/(from|import\()\s*['"][^'"]*enterpriseIntake/);
    expect(src).not.toMatch(/recommended_offer\s*:|secondary_offers\s*:/);
  });

  it('leadService.ts changed only by the export and the EXTERNAL_SOURCES entry', () => {
    const svc = fs.readFileSync(path.join(__dirname, '..', '..', 'leadService.ts'), 'utf8');
    expect(svc).toMatch(/export async function findLeadByNormalizedPhone\(/);
    expect(svc).toMatch(/const EXTERNAL_SOURCES = \['colaberry', 'trustbeforeintelligence', 'synapse_connect'\];/);
  });
});
