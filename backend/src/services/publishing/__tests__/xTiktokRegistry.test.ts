import {
  decidePublishMode,
  getProviderCapabilities,
  IMPLEMENTED_CONNECTORS,
  judgedByConnection,
  SELF_REFRESHING_CONNECTORS,
} from '../providerCapabilities';
import { LIVE_ADAPTER_KEYS, makeAdapterFactory, type LiveAdapterDeps } from '../adapterRegistry';
import { HandoffAdapter } from '../handoffAdapter';
import { decideLastMark, LEDGER_EVENT_TYPES } from '../publishLedger';

/**
 * Registry facts the X and TikTok publishers change, pinned so a later edit cannot quietly undo
 * them - and the ledger rule both adapters rely on.
 */

const deps: LiveAdapterDeps = {
  getToken: jest.fn(async () => 'unused'),
  getAuthorUrn: jest.fn(async () => 'unused'),
  readMedia: jest.fn(async () => Buffer.alloc(0)),
  getTargetId: jest.fn(async () => 'unused'),
  signedUrlFor: jest.fn(async () => 'unused'),
};

describe.each(['x', 'tiktok'] as const)('%s in the registry', (provider) => {
  it('is implemented, has a live adapter, and is self-serve with publish supported', () => {
    expect(IMPLEMENTED_CONNECTORS.has(provider)).toBe(true);
    expect(LIVE_ADAPTER_KEYS).toContain(provider);
    const caps = getProviderCapabilities(provider);
    expect(caps.supports.publish).toBe(true);
    expect(caps.appReview.status).toBe('self_serve');
    expect(caps.asOf).toBe('2026-12-30');
  });

  it('is still HANDOFF until LIVE_CONNECTORS names it - merging this switches nothing on', () => {
    const off = decidePublishMode(getProviderCapabilities(provider), 'publish', new Set());
    expect(off.mode).toBe('handoff');
    if (off.mode === 'handoff') expect(off.reasons.join(' ')).toMatch(/switched off on this server/);
    expect(decidePublishMode(getProviderCapabilities(provider), 'publish', new Set([provider]))).toEqual({ mode: 'direct' });
    expect(makeAdapterFactory('live', () => new Date(), deps)(provider)).toBeInstanceOf(HandoffAdapter);
  });

  it('is judged by its connection, because its adapter renews its own access token', () => {
    expect(SELF_REFRESHING_CONNECTORS.has(provider)).toBe(true);
    expect(judgedByConnection(provider)).toBe(true);
  });
});

describe('the capability notes stay honest', () => {
  it('TikTok says posts stay SELF_ONLY until the audit; X names the prepaid credits', () => {
    expect(getProviderCapabilities('tiktok').appReview.note).toMatch(/SELF_ONLY until the TikTok audit passes and TIKTOK_API_AUDITED=true/);
    expect(getProviderCapabilities('x').appReview.note).toMatch(/prepaid credits.*\$0\.015 per post, \$0\.20 per post with a link/);
    expect(getProviderCapabilities('x').requiredScopes).toContain('media');
  });
});

describe('decideLastMark', () => {
  const row = (seq: number, eventType: string, payload: Record<string, unknown> = {}) => ({ seq, eventType, occurredAt: new Date('2026-12-30T15:00:00Z'), payload });

  it('nothing recorded -> may post', () => {
    expect(decideLastMark([])).toBeNull();
  });

  it('created wins and carries the id; a manual retry never clears it', () => {
    const m = decideLastMark([row(1, LEDGER_EVENT_TYPES.started), row(2, LEDGER_EVENT_TYPES.created, { external_id: '99', username: 'u' }), row(3, 'manual_retry')]);
    expect(m).toMatchObject({ kind: 'created', externalId: '99', detail: { username: 'u' } });
  });

  it('a lone started is unknown; a newer manual retry clears it; an older one does not', () => {
    expect(decideLastMark([row(1, LEDGER_EVENT_TYPES.started)])?.kind).toBe('started');
    expect(decideLastMark([row(1, LEDGER_EVENT_TYPES.started), row(2, 'manual_retry')])).toBeNull();
    expect(decideLastMark([row(1, 'manual_retry'), row(2, LEDGER_EVENT_TYPES.started)])?.kind).toBe('started');
  });

  it('started then rejected -> may post; a created row with no id is treated as unknown', () => {
    expect(decideLastMark([row(1, LEDGER_EVENT_TYPES.started), row(2, LEDGER_EVENT_TYPES.rejected)])?.kind).toBe('rejected');
    expect(decideLastMark([row(1, LEDGER_EVENT_TYPES.created, {})])?.kind).toBe('started');
  });
});
