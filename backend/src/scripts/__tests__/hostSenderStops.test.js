// Stop guard R4 (D18): the two host-cron senders that reach people outside staff ask the
// .js twin (lib/automatedSendStop.js) before anything is written or sent.
//
// Behaviour: heldByStop() answers from the reader it is given (flag on and unreadable both hold).
// Placement: a static read of each script proves the question is asked BEFORE the first write
// (the ledger claim / the state file) and before the transport, so a held run leaves nothing
// behind and the next run after the stop sends only work that is still due (X5, stateless).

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

describe('placement: asked before the first write and the transport', () => {
  test('interview prep: before the state file is read/written and before any student send', () => {
    const s = src('dailyInterviewPrepNudges.js');
    const live = s.indexOf('// LIVE: send each person');
    const gate = s.indexOf('await heldByStop()', live);
    expect(live).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(live);
    expect(gate).toBeLessThan(s.indexOf('const state = readState();', live));
    expect(gate).toBeLessThan(s.indexOf('await sendStudent(', live));
    expect(gate).toBeLessThan(s.indexOf('writeState(state);', live));
  });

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
