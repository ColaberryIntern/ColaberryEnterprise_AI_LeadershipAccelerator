import express from 'express';
import request from 'supertest';
import { buildVoiceWebhookRouter } from '../../routes/voiceWebhookRoutes';
import { BROWSER_ANSWER_PATH, BROWSER_STATUS_PATH, type BrowserWebhookDeps } from '../voiceBrowserWebhookController';
import { HANGUP_TWIML, type VoiceWebhookDeps } from '../voiceTwilioWebhookController';
import { computeTwilioSignature } from '../../services/voice/twilio/twilioSignature';
import { mintToken, type TokenClaims } from '../../services/voice/twilio/correlationToken';
import { loadVoiceConfig } from '../../services/voice/voiceConfig';

// AB3.4: the TwiML App's Voice URL and Status Callback for console browser test calls.
const BASE = 'https://voice.example.test';
const TOKEN = 'auth-token-for-tests-0123456789';
const ACCOUNT = 'AC' + 'c3'.repeat(16);
const APP = 'AP' + 'a1'.repeat(16);
const SID = 'CA' + 'd4'.repeat(16);
const CALL = '0b1c2d3e-4f50-4617-8899-aabbccddeeff';
const CLIENT = 'client:vsadmin_0123456789abcdef';
const ENV = { VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550100', VOICE_PUBLIC_BASE_URL: BASE, VOICE_BROWSER_CALL_APP_SID: APP };

function harness(over: Partial<BrowserWebhookDeps> = {}, env: Record<string, string> = ENV) {
  const logs: Record<string, unknown>[] = [];
  const nonces = new Set<string>();
  const d: BrowserWebhookDeps = {
    config: () => loadVoiceConfig(env), authToken: () => TOKEN, accountSid: () => ACCOUNT,
    consumeToken: jest.fn(async (c: TokenClaims) => { if (nonces.has(c.nonce)) return 'replay' as const; nonces.add(c.nonce); return 'consumed' as const; }),
    browserWaiting: jest.fn(async () => ({ engine: 'conversation_relay', maxSeconds: 120 })),
    hasPinnedSession: jest.fn(() => true),
    bindCallSid: jest.fn(async () => true),
    connectTwiml: jest.fn(async () => '<Response><Connect><ConversationRelay/></Connect></Response>'),
    scheduleHangup: jest.fn(),
    browserCallForSid: jest.fn(async (sid: string) => (sid === SID ? CALL : null)),
    appendCallEvents: jest.fn(async () => ({ inserted: 1, duplicates: 0, unknownCall: false })),
    recomputeCall: jest.fn(async () => ({ terminalAt: '2026-11-30T12:00:00Z' })),
    onCallEnded: jest.fn(),
    now: () => Date.now(), log: (l) => logs.push(l),
    ...over,
  };
  const app = express();
  app.use(buildVoiceWebhookRouter({ config: () => loadVoiceConfig(env) } as unknown as VoiceWebhookDeps, undefined, d));
  app.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { app, d, logs };
}
const signed = (app: express.Express, path: string, params: Record<string, string>, token = TOKEN) =>
  request(app).post(path).type('form').set('X-Twilio-Signature', computeTwilioSignature(token, BASE + path, params)).send(params);
const answerBody = (over: Record<string, string> = {}) => ({ AccountSid: ACCOUNT, CallSid: SID, ApplicationSid: APP, From: CLIENT, Direction: 'inbound', ref: mintToken(CALL, 'twiml', 300), ...over });

describe('browser answer route (AB3.4)', () => {
  it('a signed call from a console identity through our app speaks the pinned version, binds the CallSid and arms the time limit', async () => {
    const { app, d } = harness();
    const r = await signed(app, BROWSER_ANSWER_PATH, answerBody());
    expect(r.status).toBe(200);
    expect(r.text).toContain('<ConversationRelay/>');
    expect(d.bindCallSid).toHaveBeenCalledWith(CALL, SID);
    expect(d.scheduleHangup).toHaveBeenCalledWith(SID, 120, CALL);
    expect(d.consumeToken).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Record<string, string>, string]>([
    ['another TwiML App', { ApplicationSid: 'AP' + 'b2'.repeat(16) }, 'TwilioApplicationMismatch'],
    ['no app at all', { ApplicationSid: '' }, 'ValidationError'],
    ['a phone caller instead of a console identity', { From: '+15555550100' }, 'BrowserCallerInvalid'],
    ['some other client identity', { From: 'client:someone' }, 'BrowserCallerInvalid'],
    ['another Twilio account', { AccountSid: 'AC' + 'e5'.repeat(16) }, 'TwilioAccountMismatch'],
  ])('refuses %s with 403/400 and writes nothing', async (_n, over, errorClass) => {
    const { app, d, logs } = harness();
    const r = await signed(app, BROWSER_ANSWER_PATH, answerBody(over));
    expect([400, 403]).toContain(r.status);
    expect(logs).toContainEqual(expect.objectContaining({ error_class: errorClass }));
    expect(d.consumeToken).not.toHaveBeenCalled();
    expect(d.bindCallSid).not.toHaveBeenCalled();
  });

  it('refuses an unsigned or wrongly signed request with 403', async () => {
    const { app, logs } = harness();
    expect((await request(app).post(BROWSER_ANSWER_PATH).type('form').send(answerBody())).status).toBe(403);
    expect((await signed(app, BROWSER_ANSWER_PATH, answerBody(), 'wrong-token-0123456789')).status).toBe(403);
    expect(logs.filter((l) => l.error_class === 'TwilioSignatureInvalid')).toHaveLength(2);
  });

  it.each<[string, Partial<BrowserWebhookDeps>, Record<string, string>, string]>([
    ['a forged reference', {}, { ref: 'not-a-token' }, 'CorrelationTokenInvalid'],
    ['a phone-status reference', {}, { ref: mintToken(CALL, 'status', 300) }, 'CorrelationTokenInvalid'],
    ['a call that is not a waiting browser test', { browserWaiting: jest.fn(async () => null) }, {}, 'NotABrowserTest'],
    ['a version no longer held (never another agent)', { hasPinnedSession: jest.fn(() => false) }, {}, 'SessionExpired'],
    ['a CallSid bound to another call', { bindCallSid: jest.fn(async () => false) }, {}, 'CallSidConflict'],
  ])('hangs up (TwiML, never an application error) on %s', async (_n, over, body, errorClass) => {
    const { app, d, logs } = harness(over);
    const r = await signed(app, BROWSER_ANSWER_PATH, answerBody(body));
    expect([r.status, r.text]).toEqual([200, HANGUP_TWIML]);
    expect(logs).toContainEqual(expect.objectContaining({ error_class: errorClass }));
    expect(d.connectTwiml).not.toHaveBeenCalled();
    expect(d.scheduleHangup).not.toHaveBeenCalled();
  });

  it('never spends the single-use reference on a call that is not a waiting browser test, or whose version is gone', async () => {
    for (const over of [{ browserWaiting: jest.fn(async () => null) }, { hasPinnedSession: jest.fn(() => false) }]) {
      const { app, d } = harness(over);
      expect((await signed(app, BROWSER_ANSWER_PATH, answerBody())).text).toBe(HANGUP_TWIML);
      expect(d.consumeToken).not.toHaveBeenCalled();
    }
  });

  it('the reference is single use: a replay hangs up', async () => {
    const { app, d } = harness();
    const body = answerBody();
    expect((await signed(app, BROWSER_ANSWER_PATH, body)).text).toContain('ConversationRelay');
    expect((await signed(app, BROWSER_ANSWER_PATH, body)).text).toBe(HANGUP_TWIML);
    expect(d.connectTwiml).toHaveBeenCalledTimes(1);
  });

  it('a database failure hangs up instead of leaving the admin on a dead line', async () => {
    const { app, logs } = harness({ browserWaiting: jest.fn(async () => { throw Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }); }) });
    expect((await signed(app, BROWSER_ANSWER_PATH, answerBody())).text).toBe(HANGUP_TWIML);
    expect(logs).toContainEqual(expect.objectContaining({ event: 'voice_browser_answer_failed', error_class: 'SequelizeConnectionError' }));
  });

  it('does not exist without a configured TwiML App, or with voice off', async () => {
    for (const env of [{ ...ENV, VOICE_BROWSER_CALL_APP_SID: '' }, { ...ENV, VOICE_TEST_ENABLED: 'false' }]) {
      const { app } = harness({}, env);
      expect((await signed(app, BROWSER_ANSWER_PATH, answerBody())).body).toEqual({ error: 'fell through' });
    }
  });

  it('never logs the caller field', async () => {
    const { app, logs } = harness();
    await signed(app, BROWSER_ANSWER_PATH, answerBody());
    await signed(app, BROWSER_ANSWER_PATH, answerBody({ From: '+15555550100' }));
    expect(JSON.stringify(logs)).not.toMatch(/vsadmin_|5555550100/);
  });
});

describe('browser status route (AB3.4)', () => {
  const statusBody = (over: Record<string, string> = {}) => ({ AccountSid: ACCOUNT, CallSid: SID, CallStatus: 'completed', CallDuration: '42', SequenceNumber: '0', ...over });

  it('records the end of a bound browser call once and hands it to post-call', async () => {
    const { app, d } = harness();
    expect((await signed(app, BROWSER_STATUS_PATH, statusBody())).status).toBe(204);
    expect(d.appendCallEvents).toHaveBeenCalledWith([expect.objectContaining({ callId: CALL, state: 'completed' })]);
    expect(d.onCallEnded).toHaveBeenCalledWith(CALL);
  });

  it('a duplicate delivery writes nothing new and does not end the call twice', async () => {
    const { app, d } = harness({ appendCallEvents: jest.fn(async () => ({ inserted: 0, duplicates: 1, unknownCall: false })) });
    expect((await signed(app, BROWSER_STATUS_PATH, statusBody())).status).toBe(204);
    expect(d.onCallEnded).not.toHaveBeenCalled();
  });

  it('a CallSid that is not a bound browser test is ignored (204), never written', async () => {
    const { app, d } = harness();
    expect((await signed(app, BROWSER_STATUS_PATH, statusBody({ CallSid: 'CA' + 'f6'.repeat(16) }))).status).toBe(204);
    expect(d.appendCallEvents).not.toHaveBeenCalled();
  });

  it('is signed like every Twilio route, and a database failure is a 500 so Twilio redelivers', async () => {
    const { app } = harness();
    expect((await request(app).post(BROWSER_STATUS_PATH).type('form').send(statusBody())).status).toBe(403);
    const down = harness({ appendCallEvents: jest.fn(async () => { throw Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }); }) });
    expect((await signed(down.app, BROWSER_STATUS_PATH, statusBody())).status).toBe(500);
  });
});
