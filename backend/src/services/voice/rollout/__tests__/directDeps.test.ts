import { leadDirectDeps, leadGatewayDeps, directVoiceEnabled, LEAD_TIMEZONE, LEAD_CAPS, type DirectDepsIo, type LeadDialRequest } from '../directDeps';
import { loadVoiceConfig } from '../../voiceConfig';

const FICTION = '+15555550123';
const REQ: LeadDialRequest = {
  tenantId: 't1', routeId: 'r1', versionId: 'v1', engine: 'conversation_relay', pathKey: 'agent-tool',
  leadId: 42, recipientRef: 'lead:42', idempotencyKey: 'agent_tool:cory:42:abc:2026-11-30', purpose: 'follow up',
};
const ON = { VOICE_STUDIO_ENABLED: 'true', VOICE_ROLLOUT_ENABLED: 'true', VOICE_ROLLOUT_PATHS: 'agent-tool', VOICE_ROLLOUT_FROM_NUMBER_REF: 'test-line' };

type Sel = (sql: string, r: Record<string, unknown>) => unknown[];
function io(over: Partial<DirectDepsIo> = {}, select: Sel = () => []): DirectDepsIo & { execs: Array<[string, Record<string, unknown>]> } {
  const execs: Array<[string, Record<string, unknown>]> = [];
  return {
    execs,
    select: async <T>(sql: string, r: Record<string, unknown>) => select(sql, r) as T[],
    exec: async (sql, r) => { execs.push([sql, r]); },
    normalizePhone: (p) => (p ? `+1${String(p).replace(/\D/g, '').slice(-10)}` : null),
    consent: async () => ({ allowed: true }),
    config: () => loadVoiceConfig(ON),
    voiceCallsEnabled: () => true,
    pathAllowed: () => true,
    killSwitch: async () => false,
    staffNumber: async () => false,
    reserve: jest.fn(),
    transition: jest.fn(),
    confirm: jest.fn(async () => true),
    releaseClaim: jest.fn(async () => undefined),
    provider: () => ({ error: 'none in tests' }),
    registeredTools: () => [],
    knowledgeTools: () => [],
    log: () => undefined,
    ...over,
  };
}
const leadRow = (phone: string | null, status = 'new'): Sel => (sql) => (sql.includes('FROM leads') ? [{ phone, status }] : sql.includes('COUNT(*)') ? [{ n: 0 }] : []);

describe('directDeps: gateway facts for one lead', () => {
  it('resolves only the allocated lead, to its own record number, in Central time', async () => {
    const g = leadGatewayDeps(REQ, io({}, leadRow('5555550123')));
    expect(await g.resolveDestination('lead:42')).toEqual({ e164: FICTION, timezone: LEAD_TIMEZONE });
    expect(await g.resolveDestination('lead:43')).toEqual({ e164: null, timezone: null });
    expect(await g.resolveDestination('approved-destination:test-allowed')).toEqual({ e164: null, timezone: null });
  });
  it('a lead with no usable phone resolves to nobody', async () => {
    expect((await leadGatewayDeps(REQ, io({}, leadRow(null))).resolveDestination('lead:42')).e164).toBeNull();
  });
  it('consent: allowed -> granted, refused -> missing, unreadable -> throws (the gateway blocks)', async () => {
    expect(await leadGatewayDeps(REQ, io({}, leadRow('5555550123'))).consentFor({} as never)).toBe('granted');
    expect(await leadGatewayDeps(REQ, io({ consent: async () => ({ allowed: false, reason: 'no_consent' }) }, leadRow('5555550123'))).consentFor({} as never)).toBe('missing');
    await expect(leadGatewayDeps(REQ, io({ consent: async () => ({ allowed: false, reason: 'consent_unreadable' }) }, leadRow('5555550123'))).consentFor({} as never)).rejects.toThrow();
  });
  it('suppressed: unsubscribed lead, or an earlier real-call opt-out; an unreadable count counts as suppressed', async () => {
    expect(await leadGatewayDeps(REQ, io({}, leadRow('5555550123', 'unsubscribed'))).suppressedFor({} as never, FICTION)).toBe(true);
    const optedOut: Sel = (sql) => (sql.includes('FROM leads') ? [{ phone: '5555550123', status: 'new' }] : [{ n: 1 }]);
    expect(await leadGatewayDeps(REQ, io({}, optedOut)).suppressedFor({} as never, FICTION)).toBe(true);
    const unreadable: Sel = (sql) => (sql.includes('FROM leads') ? [{ phone: '5555550123', status: 'new' }] : []);
    expect(await leadGatewayDeps(REQ, io({}, unreadable)).suppressedFor({} as never, FICTION)).toBe(true);
    expect(await leadGatewayDeps(REQ, io({}, leadRow('5555550123'))).suppressedFor({} as never, FICTION)).toBe(false);
  });
  it('the from-number comes from server config, ignores its argument, and is absent when unset', async () => {
    const r = await leadGatewayDeps(REQ, io()).resolveRoute({} as never);
    expect(r).toEqual({ routeId: 'r1', profileVersionId: 'v1', engine: 'conversation_relay', fromNumberRef: 'test-line', maxDurationSeconds: 180, caps: { ...LEAD_CAPS } });
    const unset = io({ config: () => loadVoiceConfig({ ...ON, VOICE_ROLLOUT_FROM_NUMBER_REF: '' }) });
    expect(await leadGatewayDeps(REQ, unset).resolveRoute({} as never)).toBeNull();
  });
  it('voice is enabled only with the master call switch, the studio and the rollout all on', () => {
    expect(directVoiceEnabled(io())).toBe(true);
    expect(directVoiceEnabled(io({ voiceCallsEnabled: () => false }))).toBe(false);
    expect(directVoiceEnabled(io({ config: () => loadVoiceConfig({ ...ON, VOICE_STUDIO_ENABLED: 'false' }) }))).toBe(false);
    expect(directVoiceEnabled(io({ config: () => loadVoiceConfig({ ...ON, VOICE_ROLLOUT_ENABLED: 'false' }) }))).toBe(false);
    expect(directVoiceEnabled(io({ config: () => loadVoiceConfig({ ...ON, VOICE_ENGINE_DEFAULT: 'bogus' }) }))).toBe(false);
  });
  it('only the allocated path is allowed, and only if the path allowlist also allows it', () => {
    expect(leadGatewayDeps(REQ, io()).pathAllowed('agent-tool')).toBe(true);
    expect(leadGatewayDeps(REQ, io()).pathAllowed('enterprise-intake')).toBe(false);
    expect(leadGatewayDeps(REQ, io({ pathAllowed: () => false })).pathAllowed('agent-tool')).toBe(false);
  });
});

describe('directDeps: dispatch bookkeeping', () => {
  it('loadVersion returns tenant and profile (dispatchDirect refuses a tenant mismatch without them)', async () => {
    const row = { id: 'v1', tenant_id: 't1', profile_id: 'p1', status: 'published', agent_key: 'edu-cory-outbound', brand_slug: 'colaberry', engine: 'conversation_relay', prompt: 'x' };
    const d = leadDirectDeps(REQ, io({}, (sql) => (sql.includes('voice_agent_versions') ? [row] : [])));
    expect(await d.loadVersion('v1')).toMatchObject({ id: 'v1', tenantId: 't1', profileId: 'p1', brandSlug: 'colaberry', status: 'published', agentKey: 'edu-cory-outbound' });
    expect(await leadDirectDeps(REQ, io()).loadVersion('v1')).toBeNull();
  });
  it('insertCall writes a real (not test) row for this lead and key, and reports a duplicate as false', async () => {
    let seen: Record<string, unknown> = {};
    const d = leadDirectDeps(REQ, io({}, (sql, r) => { if (sql.startsWith('INSERT INTO voice_calls')) { seen = r; return [{ id: 'c1' }]; } return []; }));
    expect(await d.insertCall({ callId: 'c1', engine: 'conversation_relay', routeId: 'r1', versionId: 'v1' })).toBe(true);
    expect(seen).toMatchObject({ t: 't1', key: REQ.idempotencyKey, ref: 'lead:42', lead: 42, route: 'r1', pv: 'v1' });
    expect(await leadDirectDeps(REQ, io()).insertCall({ callId: 'c1', engine: 'conversation_relay', routeId: 'r1', versionId: 'v1' })).toBe(false);
  });
  it('recordOutcome maps refused/blocked/unknown and leaves accepted to the carrier webhooks', async () => {
    const x = io();
    const d = leadDirectDeps(REQ, x);
    await d.recordOutcome('c1', 'accepted', undefined);
    await d.recordOutcome('c1', 'refused', 'CarrierRefused');
    await d.recordOutcome('c1', 'blocked', 'kill_switch');
    await d.recordOutcome('c1', 'unknown', 'Timeout');
    expect(x.execs.map(([, r]) => r.state)).toEqual(['failed', 'blocked', 'dispatch_unknown']);
  });
  it('confirm and release act for this request\'s tenant', async () => {
    const x = io();
    const d = leadDirectDeps(REQ, x);
    await d.confirm('claim1');
    await d.releaseClaim('claim1', true);
    expect(x.confirm).toHaveBeenCalledWith('t1', 'claim1');
    expect(x.releaseClaim).toHaveBeenCalledWith('t1', 'claim1', true);
  });
});
