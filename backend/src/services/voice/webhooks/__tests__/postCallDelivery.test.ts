import { afterFailure, BACKOFF_MINUTES, MAX_ATTEMPTS, runPostCallHooks, summaryPayload, type DeliveryDeps, type DueDelivery } from '../postCallDelivery';
import { renderCall, VersionContentSchema } from '../../profiles/versionContent';

const NOW = new Date('2026-12-01T16:00:00Z');
const due = (over: Partial<DueDelivery> = {}): DueDelivery => ({
  id: 'd1', attempts: 0, hook_id: 'h1', endpoint_url: 'https://hooks.example.com/ended', signing_secret: 'sec', include_transcript: false,
  call: { id: 'c1', agent_key: 'order-helper', version: 3, direction: 'outbound', state: 'completed', test_mode: true, duration_seconds: 42, created_at: 't0', ended_at: 't1' },
  transcript: 'Caller: call me at 214 555 0187.', ...over,
});

describe('post-call webhooks (AB3.3)', () => {
  it('retries after 1, 5, 30 and 120 minutes, then the delivery is dead (the dead letter)', () => {
    expect(BACKOFF_MINUTES).toEqual([1, 5, 30, 120]);
    expect(MAX_ATTEMPTS).toBe(5);
    for (const [attempts, minutes] of [[1, 1], [2, 5], [3, 30], [4, 120]] as const) {
      expect(afterFailure(attempts, NOW)).toEqual({ status: 'pending', nextAttemptAt: new Date(NOW.getTime() + minutes * 60_000) });
    }
    expect(afterFailure(5, NOW)).toEqual({ status: 'dead' });
  });

  it('the summary names the delivery and never holds a phone number; the transcript only when asked, redacted', () => {
    const plain = summaryPayload(due(), (t) => t);
    expect(plain).toMatchObject({ event: 'call.ended', delivery_id: 'd1', call: { id: 'c1', agent_key: 'order-helper', version: 3, test: true, duration_seconds: 42 } });
    expect(plain).not.toHaveProperty('transcript');
    const withText = summaryPayload(due({ include_transcript: true }), () => 'Caller: call me at <phone>.');
    expect(withText.transcript).toBe('Caller: call me at <phone>.');
  });

  it('a sweep enqueues, sends each due delivery once, marks it delivered; a failure is retried or dead-lettered with its class', async () => {
    const d = {
      enqueue: jest.fn(async () => 3),
      claimDue: jest.fn(async () => [due(), due({ id: 'd2', attempts: 1 }), due({ id: 'd3', attempts: 4 })]),
      markDelivered: jest.fn(async () => undefined), markFailed: jest.fn(async () => undefined),
      send: jest.fn(async (_u: string, p: unknown) => { if ((p as { delivery_id: string }).delivery_id !== 'd1') throw Object.assign(new Error('500'), { errorClass: 'UpstreamStatus' }); }),
      redact: (t: string) => t, now: () => NOW, log: jest.fn(),
    } satisfies DeliveryDeps;
    expect(await runPostCallHooks(d)).toEqual({ enqueued: 3, delivered: 1, failed: 1, dead: 1 });
    expect(d.markDelivered).toHaveBeenCalledWith('d1');
    expect(d.markFailed).toHaveBeenCalledWith('d2', 2, { status: 'pending', nextAttemptAt: new Date(NOW.getTime() + 5 * 60_000) }, 'UpstreamStatus');
    expect(d.markFailed).toHaveBeenCalledWith('d3', 5, { status: 'dead' }, 'UpstreamStatus');
    expect(d.log).toHaveBeenCalledWith(expect.objectContaining({ event: 'voice_webhook_dead_letter', delivery_id: 'd3' }));
    expect(d.send).toHaveBeenCalledTimes(3);
  });
});

describe('call variables (AB3.3)', () => {
  const content = (over: object = {}) => VersionContentSchema.parse({
    prompt: 'You call {first_name} about the {cohort} cohort. {prompt}', first_message: 'Hi {first_name}, this is about {cohort}.', disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.",
    kb_refs: [], tool_permissions: [], engine: 'conversation_relay', voice_id: null, language: 'en-US',
    safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600,
    engine_config: { variables: [{ name: 'first_name', default: 'there' }, { name: 'cohort', default: 'January' }] }, ...over,
  });

  it('declared variables fill the prompt and the greeting from the call, else their default', () => {
    const r = renderCall(content(), { prompt: 'Follow up.', variables: { first_name: 'Dana' } });
    expect(r).toMatchObject({ ok: true, greeting: expect.stringContaining('Hi Dana, this is about January.') });
    expect(r.ok && r.system).toContain('You call Dana about the January cohort. Follow up.');
    const defaults = renderCall(content(), { prompt: 'x' });
    expect(defaults.ok && defaults.greeting).toContain('Hi there, this is about January.');
  });

  it('a value cannot inject a new placeholder, and names are checked', () => {
    const r = renderCall(content(), { prompt: 'x', variables: { first_name: '{cohort} {prompt}' } });
    expect(r.ok && r.greeting).not.toContain('January January');
    for (const bad of [[{ name: 'prompt', default: 'x' }], [{ name: 'Bad Name', default: 'x' }], [{ name: 'a', default: 'x' }, { name: 'a', default: 'y' }], Array.from({ length: 11 }, (_, i) => ({ name: `v${'abcdefghijk'[i]}`, default: '' }))]) {
      expect(VersionContentSchema.safeParse({ ...content(), engine_config: { variables: bad } }).success).toBe(false);
    }
  });

  it('variables are stored in engine_config (an existing column, so a save keeps them); without them the hash is unchanged', async () => {
    const { contentHash } = await import('../../profiles/versionContent');
    const plain = content({ engine_config: {} });
    expect(contentHash(plain)).toBe(contentHash({ ...plain, engine_config: { variables: undefined } }));
    expect(contentHash(content())).not.toBe(contentHash(plain));
  });
});
