import express from 'express';
import request from 'supertest';
import { buildVoiceWebhookRouter } from '../../../../routes/voiceWebhookRoutes';
import { INBOUND_FALLBACK_TWIML, type VoiceWebhookDeps } from '../../../../controllers/voiceTwilioWebhookController';
import { createTwilioCarrier } from '../../providers/twilioCarrier';
import { amdEventKey, twilioStatusToEvents } from '../../twilio/twilioStatusMap';
import { computeTwilioSignature } from '../../twilio/twilioSignature';
import { mintToken } from '../../twilio/correlationToken';
import { loadVoiceConfig } from '../../voiceConfig';
import { onMachineAnswered, type MachineAnswerDeps } from '../machineAnswer';
import type { AuthorizedDispatch, CanonicalCallEvent } from '../../contracts/schemas';

const BASE = 'https://enterprise.colaberry.ai';
const TOKEN = 'auth-token-for-tests-0123456789';
const ACCOUNT = 'AC' + 'e5'.repeat(16);
const CALL = '2b1c2d3e-4f50-4617-8899-aabbccddeeff';
const SID = 'CA' + 'f6'.repeat(16);
const OURS = '+15555550199';

describe('dialing asks for async machine detection only when it is on', () => {
  const dispatch: AuthorizedDispatch = {
    contractVersion: 1, callId: CALL, reservationId: '1b1c2d3e-4f50-4617-8899-aabbccddeeff', engine: 'conversation_relay', routeId: 'r1',
    profileVersionId: 'v1', destinationE164: '+15555550100', fromNumberRef: 'num-1', maxDurationSeconds: 180, testMode: true, authorizedAt: '2026-11-29T20:00:00.000Z',
  };
  const place = async (machineDetection?: boolean) => {
    const f = jest.fn().mockResolvedValue(new Response(JSON.stringify({ sid: SID }), { status: 201 }));
    const creds = { accountSid: ACCOUNT, apiKeySid: 'SK' + '2'.repeat(32), apiKeySecret: 'secret-secret-secret' };
    await createTwilioCarrier({ creds, fetchImpl: f as unknown as typeof fetch, resolveFromNumber: async () => OURS, statusCallbackUrl: (id) => `https://x.test/status?ref=${id}`, machineDetection }).placeCall(dispatch, 'https://x.test/twiml');
    return new URLSearchParams(f.mock.calls[0][1].body);
  };
  it('on: async (the call connects without waiting), the verdict goes to the signed status URL', async () => {
    const form = await place(true);
    expect([form.get('MachineDetection'), form.get('AsyncAmd'), form.get('AsyncAmdStatusCallback'), form.get('AsyncAmdStatusCallbackMethod')])
      .toEqual(['Enable', 'true', `https://x.test/status?ref=${CALL}`, 'POST']);
  });
  it('off: nothing is requested', async () => {
    const form = await place(false);
    expect(form.has('MachineDetection')).toBe(false);
    expect(form.has('AsyncAmd')).toBe(false);
  });
});

describe('the verdict becomes one carrier event', () => {
  it('machine and human verdicts map to answeredBy with one key per call', () => {
    const [m] = twilioStatusToEvents(CALL, { AccountSid: ACCOUNT, CallSid: SID, AnsweredBy: 'machine_start', MachineDetectionDuration: '3100' }, '2026-11-29T20:00:00.000Z');
    expect(m).toMatchObject({ state: 'answered', answeredBy: 'machine', eventKey: amdEventKey(SID), providerCallId: SID, source: 'carrier' });
    expect(twilioStatusToEvents(CALL, { CallSid: SID, AnsweredBy: 'human' }, 'x')[0].answeredBy).toBe('human');
  });
  it('a normal status callback is unchanged, and a verdict without a valid CallSid is nothing', () => {
    expect(twilioStatusToEvents(CALL, { CallSid: SID, CallStatus: 'completed', AnsweredBy: 'human', SequenceNumber: '3' }, 'x')[0].eventKey).toBe(`twilio:${SID}:completed:3`);
    expect(twilioStatusToEvents(CALL, { CallSid: 'nope', AnsweredBy: 'machine_start' }, 'x')).toEqual([]);
  });
});

describe('what a machine answer does', () => {
  const deps = (mode: MachineAnswerDeps['mode'] extends () => infer M ? M : never, hangup = jest.fn().mockResolvedValue(undefined)) => {
    const logs: Record<string, unknown>[] = [];
    return { d: { mode: () => mode, hangup, log: (l: Record<string, unknown>) => logs.push(l) } as MachineAnswerDeps, hangup, logs };
  };
  it('record (the default) never hangs up', async () => {
    const x = deps('record');
    expect(await onMachineAnswered(CALL, SID, x.d)).toBe('recorded');
    expect(x.hangup).not.toHaveBeenCalled();
    expect(loadVoiceConfig({}).VOICE_MACHINE_DETECTION).toBe('record');
  });
  it('hangup ends the call once; a failed hang-up is logged with its class, never thrown', async () => {
    const x = deps('hangup');
    expect(await onMachineAnswered(CALL, SID, x.d)).toBe('hung_up');
    expect(x.hangup).toHaveBeenCalledWith(SID);
    const y = deps('hangup', jest.fn().mockRejectedValue(Object.assign(new Error('x'), { errorClass: 'RateLimitError' })));
    expect(await onMachineAnswered(CALL, SID, y.d)).toBe('hangup_failed');
    expect(y.logs).toEqual([expect.objectContaining({ event: 'voice_machine_hangup_failed', error_class: 'RateLimitError' })]);
  });
  it('an unknown mode value makes the whole config invalid (fail safe), never a silent hang-up', () => {
    expect(loadVoiceConfig({ VOICE_MACHINE_DETECTION: 'always' }).valid).toBe(false);
  });
});

describe('the status webhook accepts the verdict and acts once', () => {
  function app(over: Partial<VoiceWebhookDeps> = {}) {
    const keys = new Set<string>();
    const stored: CanonicalCallEvent[] = [];
    const machine: string[] = [];
    const deps: VoiceWebhookDeps = {
      config: () => loadVoiceConfig({ VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550100', VOICE_PUBLIC_BASE_URL: BASE }),
      authToken: () => TOKEN, accountSid: () => ACCOUNT,
      appendCallEvents: async (events) => { let inserted = 0; let duplicates = 0; for (const e of events) { if (keys.has(e.eventKey)) duplicates++; else { keys.add(e.eventKey); stored.push(e); inserted++; } } return { inserted, duplicates, unknownCall: false }; },
      consumeToken: async () => 'consumed', recomputeCall: async () => null, ownsNumber: async (n) => n === OURS,
      connectTwiml: async () => '<Response/>', inboundTwiml: async () => INBOUND_FALLBACK_TWIML,
      onMachineAnswered: (callId, sid) => machine.push(`${callId}:${sid}`),
      now: () => Date.now(), log: () => undefined, ...over,
    };
    const a = express();
    a.use(buildVoiceWebhookRouter(deps));
    a.use((_q, r) => r.status(404).end());
    return { a, stored, machine };
  }
  const post = (a: express.Express, path: string, params: Record<string, string>) =>
    request(a).post(path).type('form').set('X-Twilio-Signature', computeTwilioSignature(TOKEN, BASE + path, params)).send(params);
  const statusPath = () => `/api/webhook/voice/twilio/status?ref=${encodeURIComponent(mintToken(CALL, 'status', 3600))}`;
  const verdict = (AnsweredBy: string) => ({ AccountSid: ACCOUNT, CallSid: SID, AnsweredBy, MachineDetectionDuration: '3100' });

  it('a machine verdict with no To/From is accepted, stored, and acted on once; a redelivery is a duplicate', async () => {
    const x = app();
    expect((await post(x.a, statusPath(), verdict('machine_start'))).status).toBe(204);
    expect((await post(x.a, statusPath(), verdict('machine_start'))).status).toBe(204);
    expect(x.stored).toHaveLength(1);
    expect(x.machine).toEqual([`${CALL}:${SID}`]);
  });
  it('a human verdict is stored and nothing is done', async () => {
    const x = app();
    await post(x.a, statusPath(), verdict('human'));
    expect(x.stored[0].answeredBy).toBe('human');
    expect(x.machine).toEqual([]);
  });
  it('without our signed per-call reference the verdict is refused', async () => {
    const x = app();
    expect((await post(x.a, '/api/webhook/voice/twilio/status', verdict('machine_start'))).status).toBe(403);
    expect(x.machine).toEqual([]);
  });
  it('the exemption is only for a verdict on the status route: a status without our number, or the twiml route, is still 400', async () => {
    const x = app();
    expect((await post(x.a, statusPath(), { AccountSid: ACCOUNT, CallSid: SID, CallStatus: 'completed', SequenceNumber: '1' })).status).toBe(400);
    const twiml = `/api/webhook/voice/twilio/twiml?ref=${encodeURIComponent(mintToken(CALL, 'twiml', 120))}`;
    expect((await post(x.a, twiml, verdict('machine_start'))).status).toBe(400);
  });
  it('a verdict signed with the wrong token, or for another account, is refused', async () => {
    const x = app();
    const params = verdict('machine_start');
    const p = statusPath();
    expect((await request(x.a).post(p).type('form').set('X-Twilio-Signature', computeTwilioSignature('wrong-token-0123456789', BASE + p, params)).send(params)).status).toBe(403);
    expect((await post(x.a, statusPath(), { ...params, AccountSid: 'AC' + '0'.repeat(32) })).status).toBe(403);
    expect(x.machine).toEqual([]);
  });
});
