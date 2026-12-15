/**
 * The authentication gate on POST /api/webhook/ghl/sms-reply.
 *
 * An auth check that runs after the side effect is decoration, so the question
 * these tests answer is not "does it return 401" but "does anything happen
 * before it does". The handler can compose an SMS to a real lead with a body the
 * caller influenced, and can permanently suppress a lead on a STOP keyword, so
 * the gate has to come before the lead lookup, the model call, the send and the
 * opt-out.
 *
 * (Harness taken from replyClassificationHook.test.ts; the handler signature is
 * real and only its collaborators are mocked.)
 */
let configuredToken = '';

const processOptOut = jest.fn();
const generateMessage = jest.fn();
const sendSmsViaGhl = jest.fn();
const logActivity = jest.fn();
const recordReplyClassification = jest.fn();

jest.mock('../../config/env', () => ({
  env: {
    // A getter, so each test can set the configured token before it calls the
    // handler. Read at call time, never at module load.
    get ghlWebhookToken() { return configuredToken; },
    growthJourney: { growthJourneyEnabled: false, journeySignalIngest: false, journeyClassification: false, journeyExecution: false },
  },
}));
jest.mock('../../models', () => ({
  Lead: { findOne: jest.fn(), findByPk: jest.fn() },
  InteractionOutcome: { create: jest.fn() },
  Campaign: { findOne: jest.fn().mockResolvedValue(null), findByPk: jest.fn() },
  CampaignLead: { findOne: jest.fn().mockResolvedValue(null) },
  CampaignSimulation: { findOne: jest.fn().mockResolvedValue(null) },
  CampaignSimulationStep: { findOne: jest.fn() },
  FollowUpSequence: {},
}));
jest.mock('../../models/ScheduledEmail', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/automatedSendStop', () => require('../../services/__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());
jest.mock('../../services/activityService', () => ({ logActivity: (...a: unknown[]) => logActivity(...a) }));
jest.mock('../../services/communicationLogService', () => ({
  logCommunication: jest.fn().mockResolvedValue(undefined),
  getLeadComms: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../services/testing/campaignSimulator', () => ({ respondAsLead: jest.fn() }));
jest.mock('../../services/unsubscribeEnforcementService', () => ({
  processOptOut: (...a: unknown[]) => processOptOut(...a),
  detectStopKeyword: (msg: string) => /^\s*stop\s*$/i.test(msg),
}));
jest.mock('../../services/ghlService', () => ({
  addContactNote: jest.fn().mockResolvedValue(undefined),
  sendSmsViaGhl: (...a: unknown[]) => sendSmsViaGhl(...a),
}));
jest.mock('../../services/aiMessageService', () => ({ generateMessage: (...a: unknown[]) => generateMessage(...a) }));
jest.mock('../../services/communicationSafetyService', () => ({
  checkLeadSendable: jest.fn().mockResolvedValue({ sendable: false, reason: 'test' }),
}));
jest.mock('../../services/growthJourney/replyClassificationHook', () => ({
  recordReplyClassification: (...a: unknown[]) => recordReplyClassification(...a),
}));

import { Lead } from '../../models';
import { handleGhlSmsReply } from '../ghlWebhookController';
import { GHL_WEBHOOK_TOKEN_HEADER } from '../../services/ghlWebhookAuth';
import { stopDouble, CLEAR, ON, UNREADABLE } from '../../services/__tests__/helpers/automatedSendStopDouble';

const SECRET = 'a-token-of-some-length-32-chars!';
const CONTACT = 'ghl-1';
const LEAD = { id: 501, name: 'A Person', email: 'person@example.com', phone: '+15550001111', ghl_contact_id: CONTACT };

function ghlReq(message: string, opts: { header?: string; query?: string } = {}) {
  const req: any = {
    body: { contactId: CONTACT, phone: '+15550001111', message, campaignTag: null },
    headers: opts.header === undefined ? {} : { [GHL_WEBHOOK_TOKEN_HEADER]: opts.header },
    query: opts.query === undefined ? {} : { token: opts.query },
  };
  const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  return { req, res };
}

/** Everything an unauthenticated caller must not be able to reach. */
function expectNothingHappened() {
  expect(Lead.findOne).not.toHaveBeenCalled();
  expect(processOptOut).not.toHaveBeenCalled();
  expect(generateMessage).not.toHaveBeenCalled();
  expect(sendSmsViaGhl).not.toHaveBeenCalled();
  expect(logActivity).not.toHaveBeenCalled();
  expect(recordReplyClassification).not.toHaveBeenCalled();
}

let warnings: string[] = [];

beforeEach(() => {
  configuredToken = '';
  warnings = [];
  for (const m of [processOptOut, generateMessage, sendSmsViaGhl, logActivity, recordReplyClassification]) m.mockReset();
  (Lead.findOne as jest.Mock).mockReset().mockResolvedValue(null);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warnings.push(a.map(String).join(' ')); });
});
afterEach(() => jest.restoreAllMocks());

describe('a token IS configured', () => {
  beforeEach(() => { configuredToken = SECRET; });

  it('refuses a request with no token, before doing anything at all', async () => {
    const { req, res } = ghlReq('yes please call me');
    await handleGhlSmsReply(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'unauthorized' });
    expectNothingHappened();
  });

  it('refuses a wrong token', async () => {
    const { req, res } = ghlReq('hello', { header: `${SECRET.slice(0, -1)}?` });
    await handleGhlSmsReply(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expectNothingHappened();
  });

  it('refuses a STOP without a token, so nobody can suppress a lead from outside', async () => {
    // The destructive one. An opt-out is a permanent write on a real person's
    // record, and before this gate existed a bare POST was enough to cause it.
    const { req, res } = ghlReq('STOP');
    await handleGhlSmsReply(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(processOptOut).not.toHaveBeenCalled();
    expectNothingHappened();
  });

  it('says nothing about the payload or the secret when it refuses', async () => {
    const { req, res } = ghlReq('a message with words in it', { header: 'guess-1' });
    await handleGhlSmsReply(req, res);

    const said = warnings.join('\n');
    expect(said).toContain('webhook_auth_rejected'); // control: we are reading the right line
    expect(said).not.toContain(SECRET);
    expect(said).not.toContain('guess-1');
    expect(said).not.toContain('a message with words in it');
    expect(said).not.toContain(CONTACT);
  });

  it('admits the right token in the header, and gets on with the request', async () => {
    const { req, res } = ghlReq('yes please call me', { header: SECRET });
    await handleGhlSmsReply(req, res);

    expect(Lead.findOne).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.status).not.toHaveBeenCalledWith(401);
  });

  it('admits the right token in the query string', async () => {
    const { req, res } = ghlReq('yes please call me', { query: SECRET });
    await handleGhlSmsReply(req, res);

    expect(Lead.findOne).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(401);
  });

  it('does not warn that auth is unenforced when it is enforced', async () => {
    const { req, res } = ghlReq('hello', { header: SECRET });
    await handleGhlSmsReply(req, res);

    expect(warnings.join('\n')).not.toContain('webhook_auth_unenforced');
  });
});

describe('stop guard R4: the auto-reply stops with the kill switch', () => {
  afterEach(() => stopDouble.reset());

  it('records the inbound, then composes and sends nothing while the switch is on', async () => {
    stopDouble.always(ON);
    (Lead.findOne as jest.Mock).mockResolvedValue(LEAD);
    const { req, res } = ghlReq('yes please call me');
    await handleGhlSmsReply(req, res);

    expect(logActivity).toHaveBeenCalled(); // the inbound is still recorded
    expect(generateMessage).not.toHaveBeenCalled();
    expect(sendSmsViaGhl).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ held: true, reason: 'kill_switch' }));
  });

  it('an unreadable switch is a stop too', async () => {
    stopDouble.always(UNREADABLE);
    (Lead.findOne as jest.Mock).mockResolvedValue(LEAD);
    const { req, res } = ghlReq('yes please call me');
    await handleGhlSmsReply(req, res);
    expect(sendSmsViaGhl).not.toHaveBeenCalled();
  });

  it('stop B: a stop that lands while the reply is being composed still sends nothing', async () => {
    stopDouble.sequence(CLEAR, ON);
    (Lead.findOne as jest.Mock).mockResolvedValue(LEAD);
    jest.requireMock('../../services/communicationSafetyService').checkLeadSendable.mockResolvedValueOnce({ sendable: true });
    (generateMessage as jest.Mock).mockResolvedValueOnce({ body: 'Happy to help, here is the link.' });
    const { req, res } = ghlReq('yes please call me');
    await handleGhlSmsReply(req, res);
    expect(generateMessage).toHaveBeenCalled();
    expect(sendSmsViaGhl).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ held: true, reason: 'kill_switch' }));
  });
});

describe('no token configured, which is how this deploys', () => {
  it('still serves the request, so shipping this cannot break the live GHL path', async () => {
    // The deploy-safety guarantee. GHL holds this webhook's URL in a workflow we
    // do not administer, so the gate must be inert until somebody sets the token.
    (Lead.findOne as jest.Mock).mockResolvedValue(LEAD);
    const { req, res } = ghlReq('yes please call me');
    await handleGhlSmsReply(req, res);

    expect(res.status).not.toHaveBeenCalledWith(401);
    expect(Lead.findOne).toHaveBeenCalled();
  });

  it('warns once per request that the route is open, so the state is not silent', async () => {
    const { req, res } = ghlReq('hello');
    await handleGhlSmsReply(req, res);

    const unenforced = warnings.filter((w) => w.includes('webhook_auth_unenforced'));
    expect(unenforced).toHaveLength(1);
    expect(unenforced[0]).toContain('GHL_WEBHOOK_TOKEN');
  });

  it('ignores a token nobody asked for rather than refusing it', async () => {
    const { req, res } = ghlReq('hello', { header: 'unexpected' });
    await handleGhlSmsReply(req, res);

    expect(res.status).not.toHaveBeenCalledWith(401);
  });
});
