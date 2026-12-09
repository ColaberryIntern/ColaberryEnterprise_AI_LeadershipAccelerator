// Stop guard R4 (D18): the two host-cron senders that reach people outside staff ask the
// .js twin (lib/automatedSendStop.js) before anything is written or sent.
//
// Behaviour: heldByStop() answers from the reader it is given (flag on and unreadable both hold).
// Interview prep: main() is driven with injected seams: a stopped read exits before the state file
// and the transport, a clear read proceeds. Anthropic follow-up: a static read proves the question
// is asked BEFORE the ledger claim and the transport. Either way a held run leaves nothing behind
// and the next run after the stop sends only work that is still due (X5, stateless).

const fs = require('fs');
const path = require('path');

const prep = require('../dailyInterviewPrepNudges');
const followUp = require('../sendAnthropicPartnerFollowUp');

const CLEAR = { stopped: false, cause: 'clear' };
const ON = { stopped: true, cause: 'flag_on' };
const UNREADABLE = { stopped: true, cause: 'unreadable' };

const src = (f) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

let logSpy;
beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => logSpy.mockRestore());

describe.each([
  ['dailyInterviewPrepNudges', prep.heldByStop, 'interview_prep_nudges'],
  ['sendAnthropicPartnerFollowUp', followUp.heldByStop, 'anthropic_partner_followup'],
])('%s heldByStop', (_name, heldByStop, source) => {
  test('clear: not held', async () => {
    const read = jest.fn(async () => CLEAR);
    await expect(heldByStop(read)).resolves.toBe(false);
    expect(read).toHaveBeenCalledWith(source);
  });

  test.each([['flag on', ON], ['unreadable', UNREADABLE]])('%s: held, and says so in one JSON line', async (_l, v) => {
    await expect(heldByStop(async () => v)).resolves.toBe(true);
    const line = JSON.parse(logSpy.mock.calls[0][0]);
    expect(line).toMatchObject({ outcome: 'held', context: { cause: v.cause, reason: 'kill_switch' } });
  });
});

describe('interview prep main(): behaviour of the live-mode gate (injected seams, nothing real sent)', () => {
  const plan = [
    { person: { key: 'p1', name: 'Pat One', emails: ['p1@example.test'] }, combined: { beatSig: 'b1', beats: ['T-3'], subject: 's1', count: 1 } },
    { person: { key: 'p2', name: 'Sam Two', emails: ['p2@example.test'] }, combined: { beatSig: 'b2', beats: ['T-1'], subject: 's2', count: 1 } },
  ];
  const seams = (readStop) => ({
    readStop: jest.fn(readStop),
    readMode: () => 'live',
    buildPlan: jest.fn(async () => ({ plan, totalPersons: plan.length })),
    readState: jest.fn(() => ({})),
    writeState: jest.fn(),
    sendStudent: jest.fn(async () => undefined),
  });

  test.each([['flag on', ON], ['unreadable', UNREADABLE]])('%s: exits without sending and without touching the state file', async (_l, v) => {
    const d = seams(async () => v);
    await prep.main(d);
    expect(d.readStop).toHaveBeenCalledWith('interview_prep_nudges');
    expect(d.sendStudent).not.toHaveBeenCalled();
    expect(d.readState).not.toHaveBeenCalled();
    expect(d.writeState).not.toHaveBeenCalled();
  });

  test('clear: proceeds, sends one combined email per person and records state (control)', async () => {
    const d = seams(async () => CLEAR);
    await prep.main(d);
    expect(d.sendStudent).toHaveBeenCalledTimes(2);
    expect(d.sendStudent.mock.calls.map((c) => c[0])).toEqual([['p1@example.test'], ['p2@example.test']]);
    expect(d.writeState).toHaveBeenCalledTimes(1);
    expect(Object.keys(d.writeState.mock.calls[0][0])).toEqual(['p1', 'p2']);
  });
});

describe('placement: asked before the first write and the transport', () => {

  test('anthropic follow-up: after the reply check, before the ledger claim and the send', () => {
    const s = src('sendAnthropicPartnerFollowUp.js');
    const body = s.indexOf('async function main()');
    const gate = s.indexOf('await heldByStop()', body);
    expect(gate).toBeGreaterThan(s.indexOf('detectReplyOrBlock(', body));
    expect(gate).toBeLessThan(s.indexOf('ledgerLib.claim(ledger', body));
    expect(gate).toBeLessThan(s.indexOf('sendMailWithRetry(transport()', body));
  });

  test('neither script runs main() when required (so the tests above never send)', () => {
    expect(src('dailyInterviewPrepNudges.js')).toMatch(/if \(require\.main === module\) \{\s*main\(\)/);
    expect(src('sendAnthropicPartnerFollowUp.js')).toMatch(/if \(require\.main === module\) \{\s*main\(\)/);
  });
});
