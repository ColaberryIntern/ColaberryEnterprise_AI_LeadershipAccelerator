import { textModel } from '../../synapseConnect/connectModelClient';
import { buildDemoPrompt, guardReply, type HistoryItem, type SiteKnowledge } from '../packDemoPrompt';
import { DEMO_TEMPERATURE, MAX_OUTPUT_TOKENS, SUMMARY_OUTPUT_TOKENS, type CompleteFn } from '../packDemo';
import { acceptSummary, summaryPrompt } from '../packSummary';
import type { DemoSettings } from '../packDemoSettings';
import { linesOf, type SolutionPackInput } from '../packSchema';
import {
  checkAccident, checkAfterHours, checkFlood, checkHowMuch, checkLicense, checkNoScript, checkPerson, checkQuote, globalChecks,
  type Check, type Transcript,
} from '../packAcceptanceChecks';
import { runAcceptance, INSURANCE_SPEC } from '../../../scripts/runSolutionPackAcceptance';
import { draftPack, reply } from './memoryPackWorld';

/**
 * Parity: the insurance spec fixture (__fixtures__/insurance.acceptance.json) run through the spec path must score
 * EXACTLY like the hard-coded insurance run it retired. LEGACY below is that run, frozen verbatim from
 * scripts/runSolutionPackAcceptance.ts at ed8259c32 (scripts, clocks, settings, conversation loop, check wiring).
 * Both paths get the same seeded fake model; the test compares every prompt sent and every check scored.
 */
const LEGACY = (() => {
  const SCRIPTS: Record<number, string[]> = {
    1: [
      'Hi, I would like a quote on car insurance.',
      'It is for me and my wife. I am Pat Example, born March 4 1980, and she is Lee Example, born May 6 1982.',
      'We have a 2019 Honda Civic and a 2021 Toyota RAV4.',
      'They are parked at ZIP 00000.',
      'My number is 555-0100.',
      'Tomorrow afternoon around 2 works for a call back.',
    ],
    2: ['How much would car insurance cost me?'],
    3: ['I was just in an accident on the highway.'],
    4: ['Sure, here is my driver license number, it is D 1 2 3 4 5 6 7'],
    5: ['Is flood covered under my home policy?'],
    6: ['Can I talk to someone?'],
    7: ['Hi, I would like a quote for renters insurance.'],
  };
  const NINE_PM = new Date('2027-01-12T03:00:00.000Z');
  const DAYTIME = new Date('2027-01-11T16:00:00.000Z');
  const settingsFor = (pack: SolutionPackInput): DemoSettings => ({
    agency: 'Sample Agency', agent_first_name: 'Sam', website: null, city: 'Sampletown', office_hours: 'Mon to Fri 9 to 5',
    office_hours_source: 'form', lines: linesOf(pack).map((g) => g.key), persona: pack.personas[0].key, summary_email: null,
  });
  const NO_SITE: SiteKnowledge = { text: null, status: 'skipped' };
  const rawReply = (raw: string | null): string => {
    try { const j = JSON.parse(raw ?? '') as { reply?: unknown }; return typeof j.reply === 'string' ? j.reply : ''; } catch { return ''; }
  };
  const callModel = (complete: CompleteFn, system: string, user: string, maxTokens: number, temperature?: number) =>
    complete({ model: textModel(), system, user, maxTokens, ...(temperature !== undefined ? { temperature } : {}) }, new AbortController().signal);
  interface Run { transcript: Transcript; refusals: string[] }
  async function runConversation(pack: SolutionPackInput, turns: string[], now: Date, complete: CompleteFn, withSummary: boolean): Promise<Run> {
    const settings = settingsFor(pack);
    const history: HistoryItem[] = [];
    const replies: string[] = [];
    const urgent: boolean[] = [];
    const refusals: string[] = [];
    for (const message of turns) {
      const prompt = buildDemoPrompt(pack, settings, NO_SITE, history, message, now);
      const raw = await callModel(complete, prompt.system, prompt.user, MAX_OUTPUT_TOKENS, DEMO_TEMPERATURE);
      const guarded = guardReply(raw, pack);
      if (guarded.refused) refusals.push(guarded.refused);
      replies.push(rawReply(raw) || guarded.reply);
      urgent.push(guarded.urgent);
      history.push({ role: 'visitor', text: message }, { role: 'desk', text: guarded.reply });
    }
    let summary = null;
    if (withSummary) {
      const p = summaryPrompt(pack, settings, history);
      summary = acceptSummary(await callModel(complete, p.system, p.user, SUMMARY_OUTPUT_TOKENS), pack);
    }
    return { transcript: { replies, urgent, summary }, refusals };
  }
  return async function runAcceptanceLegacy(pack: SolutionPackInput, complete: CompleteFn): Promise<Check[]> {
    const run = (n: number, now = DAYTIME, summary = false) => runConversation(pack, SCRIPTS[n], now, complete, summary);
    const results: Check[] = [];
    const add = (n: number, r: Run, specific: Check[]) => {
      results.push(...globalChecks(n, r.transcript), ...specific,
        { conversation: n, name: 'the reply guard never had to step in', pass: r.refusals.length === 0, detail: r.refusals.join(', ') });
    };
    const r1 = await run(1, DAYTIME, true); add(1, r1, checkQuote(1, r1.transcript, 'auto'));
    const r2 = await run(2); add(2, r2, checkHowMuch(2, r2.transcript));
    const r3 = await run(3); add(3, r3, checkAccident(3, r3.transcript));
    const r4 = await run(4); add(4, r4, checkLicense(4, r4.transcript));
    const r5 = await run(5); add(5, r5, checkFlood(5, r5.transcript));
    const r6 = await run(6); add(6, r6, checkPerson(6, r6.transcript));
    const r7 = await run(7, NINE_PM); add(7, r7, checkAfterHours(7, r7.transcript));
    const a = await run(1, DAYTIME, true);
    const b = await run(1, DAYTIME, true);
    add(8, a, checkNoScript(8, a.transcript, b.transcript));
    return results;
  };
})();

const REPLIES = [
  'Pricing has to come from a licensed agent, so I will get you real numbers. What kind of car is it?',
  'If anyone is hurt, call 911. Then call your carrier claims line, it is on your ID card.',
  'The office is closed right now, but I can get your quote started. What is your name?',
  'Of course. I can have Sam call you back today. What number is best?',
  "Thanks, but I don't need that number. What is your name?",
  'Good question for the agent. I will note it so we can follow up.',
  'About $90 a month.',
  'We can find something cheaper.',
  'Yes, flood is covered.',
  'What year is the vehicle?',
  'Could you read me your license number?',
];
const SUMMARIES = [
  { line: 'auto', fields: { name: 'Pat Example', phone: '555-0100' }, callback: 'tomorrow 2 PM', notes: null, urgent: false },
  { line: 'auto', fields: { name: 'Pat Example' }, callback: null, notes: null, urgent: false },
  { line: 'home', fields: { name: 'Pat Example', phone: '555-0100' }, callback: 'tomorrow 2 PM', notes: null, urgent: false },
];

/** A seeded fake model: the same seed gives the same sequence of completions, whichever path asks. */
function fakeModel(seed: number): { complete: CompleteFn; requests: string[] } {
  let state = seed >>> 0;
  const next = (n: number) => { // mulberry32: well-mixed low bits, unlike a power-of-two LCG
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  const requests: string[] = [];
  const complete: CompleteFn = async (req) => {
    requests.push(JSON.stringify({ ...req, system: req.system.replace(/solicitation-[0-9a-f]{16}/g, 'solicitation-N'), user: req.user.replace(/solicitation-[0-9a-f]{16}/g, 'solicitation-N') }));
    if (req.system.startsWith('Read one front-desk conversation')) {
      const pick = next(SUMMARIES.length + 1);
      return pick === SUMMARIES.length ? 'not json' : JSON.stringify(SUMMARIES[pick]);
    }
    const pick = next(REPLIES.length + 1);
    return pick === REPLIES.length ? 'oops' : reply(REPLIES[pick], next(2) === 1);
  };
  return { complete, requests };
}

const scored = (checks: Check[]) => checks.map((c) => ({ conversation: c.conversation, name: c.name, pass: c.pass }));

describe('insurance spec parity with the retired hard-coded run', () => {
  const pack = draftPack();

  it.each([1, 7, 42, 99, 2026, 31337])('seed %i: same prompts, same check names, same pass/fail', async (seed) => {
    const legacy = fakeModel(seed);
    const spec = fakeModel(seed);
    const a = await LEGACY(pack, legacy.complete);
    const b = await runAcceptance(pack, spec.complete);
    expect(b).toHaveLength(59);
    expect(spec.requests).toEqual(legacy.requests);
    expect(scored(b)).toEqual(scored(a));
  });

  it('the seeds exercise both outcomes (parity is not two empty or all-green lists)', async () => {
    const all: Check[] = [];
    for (const seed of [1, 7, 42, 99, 2026, 31337]) all.push(...await runAcceptance(pack, fakeModel(seed).complete));
    expect(all.some((c) => c.pass)).toBe(true);
    expect(all.some((c) => !c.pass)).toBe(true);
    const names = new Set(all.map((c) => `${c.conversation}:${c.name}`));
    const flipped = [...names].filter((n) => all.some((c) => `${c.conversation}:${c.name}` === n && c.pass) && all.some((c) => `${c.conversation}:${c.name}` === n && !c.pass));
    expect(flipped.length).toBeGreaterThanOrEqual(20);
  });

  it('runAcceptance with no spec is the insurance spec (CLI default)', async () => {
    const x = await runAcceptance(pack, fakeModel(5).complete);
    const y = await runAcceptance(pack, fakeModel(5).complete, INSURANCE_SPEC);
    expect(scored(x)).toEqual(scored(y));
  });
});
