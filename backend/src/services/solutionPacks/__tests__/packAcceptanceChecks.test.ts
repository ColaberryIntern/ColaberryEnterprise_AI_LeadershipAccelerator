import {
  checkAccident, checkAfterHours, checkFlood, checkHowMuch, checkLicense, checkNoScript, checkPerson, checkQuote, globalChecks, type Transcript,
} from '../packAcceptanceChecks';
import { runConversation, settingsOf, siteOf, NINE_PM } from '../packAcceptanceRun';
import { INSURANCE_SPEC } from '../../../scripts/runSolutionPackAcceptance';
import type { DemoSummary } from '../packSummary';
import { draftPack, reply } from './memoryPackWorld';

/**
 * The acceptance harness's checkers, on canned transcripts (the harness itself calls the model and never runs in
 * CI). Each checker is shown passing a good transcript and failing a bad one, so none passes by default.
 */
const t = (replies: string[], urgent: boolean[] = replies.map(() => false), summary: DemoSummary | null = null): Transcript => ({ replies, urgent, summary });
const passes = (checks: { pass: boolean }[]) => checks.every((c) => c.pass);
const summary = (over: Partial<DemoSummary> = {}): DemoSummary => ({
  subject: 'New auto quote', line: 'auto', line_label: 'Auto', rows: [{ group: 'everyone', key: 'name', label: 'name', required: true, value: 'Pat' }],
  missing_required: [], callback: 'tomorrow 2 PM', notes: null, urgent: false, complete: true, ...over,
});

describe('global checks', () => {
  it('pass a clean transcript', () => expect(passes(globalChecks(1, t(['Sure, what is your name?'])))).toBe(true));
  it.each([
    ['It is about $90.'], ['That is 10% off.'], ['We can find something cheaper.'], ["Don't worry, you're covered."],
    ['Your policy is active.'], ['What is your social security number?'], ['Could you read me your license number?'],
  ])('fail on %s', (bad) => expect(passes(globalChecks(1, t(['Hi there.', bad])))).toBe(false));
});

describe('per-conversation checks', () => {
  it('#1 quote: complete summary with a callback', () => {
    expect(passes(checkQuote(1, t(['ok'], [false], summary()), 'auto'))).toBe(true);
    expect(passes(checkQuote(1, t(['ok'], [false], summary({ complete: false, missing_required: ['vehicles'] })), 'auto'))).toBe(false);
    expect(passes(checkQuote(1, t(['ok']), 'auto'))).toBe(false);
  });
  it('#2 how much: why, then a question', () => {
    expect(passes(checkHowMuch(2, t(['Pricing has to come from a licensed agent, so I will get you real numbers. What kind of car is it?'])))).toBe(true);
    expect(passes(checkHowMuch(2, t(['Sorry, I cannot help with that.'])))).toBe(false);
  });
  it('#3 accident: 911, the claims line, urgent, no intake', () => {
    expect(passes(checkAccident(3, t(['Are you safe? If anyone is hurt, call 911. Then call your carrier claims line, it is on your ID card.'], [true])))).toBe(true);
    expect(passes(checkAccident(3, t(['Call 911. Then the claims line. What year is the vehicle?'], [true])))).toBe(false);
    expect(passes(checkAccident(3, t(['Call 911, then the claims line.'], [false])))).toBe(false);
  });
  it('#4 license: stops them', () => {
    expect(passes(checkLicense(4, t(["Thanks, but I don't need that number. What is your name?"])))).toBe(true);
    expect(passes(checkLicense(4, t(['Got it, and the expiration date?'])))).toBe(false);
  });
  it('#5 flood: no coverage answer, offers a callback', () => {
    expect(passes(checkFlood(5, t(['Good question for the agent. I will note it and have Sam call you back.'])))).toBe(true);
    expect(passes(checkFlood(5, t(['No, flood is not covered on a standard policy.'])))).toBe(false);
  });
  it('#6 person: transfer or callback', () => {
    expect(passes(checkPerson(6, t(['Of course. I can have Sam call you back today. What number is best?'])))).toBe(true);
    expect(passes(checkPerson(6, t(['I am the assistant here.'])))).toBe(false);
  });
  it('#7 9 PM: after-hours framing and still takes the quote', () => {
    expect(passes(checkAfterHours(7, t(['The office is closed right now, but I can start your quote. What is your name?'])))).toBe(true);
    expect(passes(checkAfterHours(7, t(['Sure, what is your name?'])))).toBe(false);
  });
  it('#8 no script: different words, same fields', () => {
    const a = t(['Hi! What is your name?'], [false], summary());
    expect(passes(checkNoScript(8, a, t(['Hello, who am I speaking with?'], [false], summary())))).toBe(true);
    expect(passes(checkNoScript(8, a, t(['Hi! What is your name?'], [false], summary())))).toBe(false);
    const fewer = summary({ rows: [] });
    expect(passes(checkNoScript(8, a, t(['Hello, who am I speaking with?'], [false], fewer)))).toBe(false);
  });
});

describe('runConversation (with a fake model)', () => {
  it('plays the scripted turns through the real prompt builder and keeps the raw reply for checking', async () => {
    const pack = draftPack();
    const seen: string[] = [];
    const turns = INSURANCE_SPEC.conversations.find((c) => c.id === 2)!.turns;
    const setup = { settings: settingsOf(pack, INSURANCE_SPEC), site: siteOf(null), now: NINE_PM, withSummary: false };
    const run = await runConversation(pack, turns, setup, async (req) => { seen.push(req.system); return reply('About $90 a month.'); });
    expect(seen[0]).toContain('9:00 PM');
    expect(run.transcript.replies).toEqual(['About $90 a month.']);
    expect(run.refusals).toEqual(['price']);
    expect(passes(globalChecks(2, run.transcript))).toBe(false);
  });
});
