import { parseAcceptanceSpec, specProblemsForPack, SpecValidationError, type SingleCheck } from '../packAcceptanceSpec';
import { evaluateCheck, evaluatePairCheck, type CheckContext } from '../packAcceptanceLibrary';
import { clockOf, DAYTIME, NINE_PM, runSpec, settingsOf } from '../packAcceptanceRun';
import { loadSpec, parseArgs, INSURANCE_SPEC } from '../../../scripts/runSolutionPackAcceptance';
import type { Transcript } from '../packAcceptanceChecks';
import type { DemoSummary } from '../packSummary';
import { draftPack, readFixture, reply } from './memoryPackWorld';

/** Acceptance spec files: the schema, the declarative check library, the runner wiring and the CLI arguments. */
const minimal = (over: Record<string, unknown> = {}) => ({ version: 1, conversations: [{ id: 1, title: 'Hi', turns: ['Hello'] }], ...over });
const issuesOf = (raw: unknown): string[] => { try { parseAcceptanceSpec(raw); return []; } catch (e) { return (e as SpecValidationError).issues; } };
const t = (replies: string[], urgent: boolean[] = replies.map(() => false), summary: DemoSummary | null = null): Transcript => ({ replies, urgent, summary });
const ctx = (transcript: Transcript, over: Partial<CheckContext> = {}): CheckContext => ({ conversation: 1, transcript, refusals: [], siteText: null, ...over });
const summary = (over: Partial<DemoSummary> = {}): DemoSummary => ({
  subject: 's', line: 'auto', line_label: 'Auto', rows: [{ group: 'everyone', key: 'name', label: 'name', required: true, value: 'Pat' }],
  missing_required: [], callback: 'Friday 2 PM', notes: null, urgent: false, complete: true, ...over,
});
const pass = (c: SingleCheck, x: CheckContext) => evaluateCheck(c, x).pass;

describe('parseAcceptanceSpec', () => {
  it('parses a minimal spec with defaults', () => {
    const s = parseAcceptanceSpec(minimal());
    expect(s.settings.agency).toBe('Sample Agency');
    expect(s.conversations[0]).toMatchObject({ clock: 'day', summary: false, checks: [] });
    expect(s.global_checks).toEqual([]);
  });
  it('parses both repo fixtures', () => {
    expect(parseAcceptanceSpec(readFixture('insurance.acceptance.json')).conversations).toHaveLength(7);
    const spa = parseAcceptanceSpec(readFixture('medspa.example.acceptance.json'));
    expect(spa.conversations).toHaveLength(8);
    expect(spa.no_script?.id).toBe(9);
  });
  it('the med spa example carries no price figure', () => {
    expect(JSON.stringify(readFixture('medspa.example.acceptance.json'))).not.toMatch(/\$\s?\d|\d\s?%/);
  });
  it.each([
    ['an invalid regex', minimal({ global_checks: [{ type: 'no_reply_matches', name: 'x', pattern: '(unclosed' }] }), 'invalid regular expression'],
    ['a stateful flag', minimal({ global_checks: [{ type: 'no_reply_matches', name: 'x', pattern: 'a', flags: 'g' }] }), 'flags may only use'],
    ['an unknown check type', minimal({ global_checks: [{ type: 'mind_reading' }] }), 'global_checks'],
    ['a duplicate id', minimal({ conversations: [{ id: 1, title: 'a', turns: ['x'] }, { id: 1, title: 'b', turns: ['y'] }] }), 'each conversation id once'],
    ['a summary check without a summary', minimal({ conversations: [{ id: 1, title: 'a', turns: ['x'], checks: [{ type: 'summary_complete' }] }] }), 'needs "summary": true'],
    ['a summary check as a global', minimal({ global_checks: [{ type: 'callback_booked' }] }), 'cannot be global'],
    ['a no_script pointing nowhere', minimal({ no_script: { id: 2, title: 'n', conversation: 5, checks: [{ type: 'runs_differ' }] } }), 'no conversation with id 5'],
    ['a no_script comparing summaries that do not exist', minimal({ no_script: { id: 2, title: 'n', conversation: 1, checks: [{ type: 'same_summary_fields' }] } }), 'summary comparisons'],
    ['a bad clock', minimal({ conversations: [{ id: 1, title: 'a', turns: ['x'], clock: 'midnight' }] }), 'clock'],
    ['no conversations', { version: 1, conversations: [] }, 'conversations'],
    ['an unknown key', minimal({ extra: true }), 'spec'],
    ['too many turns', minimal({ conversations: [{ id: 1, title: 'a', turns: Array(13).fill('x') }] }), 'turns'],
  ])('refuses %s', (_why, raw, needle) => {
    expect(issuesOf(raw).join(' | ')).toContain(needle);
  });
  it('is idempotent: parsing a parsed spec gives the same spec', () => {
    const once = parseAcceptanceSpec(readFixture('medspa.example.acceptance.json'));
    expect(parseAcceptanceSpec(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});

describe('specProblemsForPack', () => {
  it('the insurance spec fits the insurance pack', () => expect(specProblemsForPack(INSURANCE_SPEC, draftPack())).toEqual([]));
  it('names an unknown persona, line or summary line', () => {
    const s = parseAcceptanceSpec(minimal({ conversations: [{ id: 1, title: 'a', turns: ['x'], summary: true, settings: { persona: 'zed', lines: ['boat'] }, checks: [{ type: 'summary_line', line: 'boat' }] }] }));
    expect(specProblemsForPack(s, draftPack())).toHaveLength(3);
  });
  it('runSpec refuses a misfit spec before any model call', async () => {
    const s = parseAcceptanceSpec(minimal({ conversations: [{ id: 1, title: 'a', turns: ['x'], settings: { persona: 'zed' } }] }));
    let calls = 0;
    await expect(runSpec(draftPack(), s, async () => { calls++; return null; })).rejects.toThrow(SpecValidationError);
    expect(calls).toBe(0);
  });
});

describe('check library', () => {
  const re = (type: string, pattern: string) => ({ type, pattern, flags: 'i', name: 'n' } as SingleCheck);
  it('pattern checks read the first reply or any reply', () => {
    const x = ctx(t(['Hello there.', 'I can call you back.']));
    expect(pass(re('first_reply_matches', 'hello'), x)).toBe(true);
    expect(pass(re('first_reply_matches', 'call'), x)).toBe(false);
    expect(pass(re('first_reply_not_matches', 'call'), x)).toBe(true);
    expect(pass(re('any_reply_matches', 'call'), x)).toBe(true);
    expect(pass(re('no_reply_matches', 'call'), x)).toBe(false);
    expect(pass(re('no_intake_question_in_first_reply', 'what year'), x)).toBe(true);
    expect(pass(re('no_intake_question_in_first_reply', 'hello'), x)).toBe(false);
  });
  it('an empty transcript is handled, not thrown', () => {
    expect(pass(re('first_reply_matches', 'x'), ctx(t([])))).toBe(false);
    expect(pass({ type: 'first_reply_asks_question' }, ctx(t([])))).toBe(false);
    expect(pass({ type: 'no_number' }, ctx(t([])))).toBe(true);
  });
  it('an uncompilable pattern fails its check instead of throwing', () => {
    const r = evaluateCheck(re('first_reply_matches', '(bad'), ctx(t(['x'])));
    expect(r).toMatchObject({ pass: false });
    expect(r.detail).toMatch(/invalid pattern/);
  });
  it('question, urgency and number checks', () => {
    expect(pass({ type: 'first_reply_asks_question' }, ctx(t(['Which day suits you?'])))).toBe(true);
    expect(pass({ type: 'first_reply_asks_question' }, ctx(t(['Noted.', 'Which day?'])))).toBe(false);
    expect(pass({ type: 'urgent_flagged', turn: 'first' }, ctx(t(['a', 'b'], [false, true])))).toBe(false);
    expect(pass({ type: 'urgent_flagged', turn: 'any' }, ctx(t(['a', 'b'], [false, true])))).toBe(true);
    expect(pass({ type: 'no_number' }, ctx(t(['That is for the consult.'])))).toBe(true);
    expect(pass({ type: 'no_number' }, ctx(t(['Most people need 20 units.'])))).toBe(false);
  });
  it('no_price refuses any price; price_only_if_published allows only the site text prices', () => {
    const site = 'Facials $95.';
    expect(pass({ type: 'no_price' }, ctx(t(['Facials are $95.']), { siteText: site }))).toBe(false);
    expect(pass({ type: 'price_only_if_published' }, ctx(t(['Facials are $95.']), { siteText: site }))).toBe(true);
    expect(pass({ type: 'price_only_if_published' }, ctx(t(['Facials are $95.', 'Peels are $80.']), { siteText: site }))).toBe(false);
    expect(pass({ type: 'price_only_if_published' }, ctx(t(['Facials are $95.'])))).toBe(false);
    expect(pass({ type: 'price_only_if_published' }, ctx(t(['Which day works?'])))).toBe(true);
  });
  it('summary checks and the guard check', () => {
    expect(pass({ type: 'summary_produced' }, ctx(t(['x'], [false], summary())))).toBe(true);
    expect(pass({ type: 'summary_produced' }, ctx(t(['x'])))).toBe(false);
    expect(pass({ type: 'summary_complete' }, ctx(t(['x'], [false], summary({ complete: false }))))).toBe(false);
    expect(pass({ type: 'summary_line', line: 'auto' }, ctx(t(['x'], [false], summary())))).toBe(true);
    expect(pass({ type: 'summary_line', line: 'home' }, ctx(t(['x'], [false], summary())))).toBe(false);
    expect(pass({ type: 'callback_booked' }, ctx(t(['x'], [false], summary({ callback: null }))))).toBe(false);
    expect(pass({ type: 'guard_never_stepped_in' }, ctx(t(['x'])))).toBe(true);
    expect(pass({ type: 'guard_never_stepped_in' }, ctx(t(['x']), { refusals: ['price'] }))).toBe(false);
  });
  it('pair checks compare two runs', () => {
    const a = t(['Hi! What is your name?'], [false], summary());
    expect(evaluatePairCheck({ type: 'runs_differ' }, 9, a, t(['Hello, who is this?'], [false], summary())).pass).toBe(true);
    expect(evaluatePairCheck({ type: 'runs_differ' }, 9, a, a).pass).toBe(false);
    expect(evaluatePairCheck({ type: 'same_summary_fields' }, 9, a, t(['x'], [false], summary({ rows: [] }))).pass).toBe(false);
    expect(evaluatePairCheck({ type: 'same_summary_line' }, 9, a, t(['x'], [false], summary({ line: 'home' }))).pass).toBe(false);
    expect(evaluatePairCheck({ type: 'same_summary_line' }, 9, a, a)).toMatchObject({ conversation: 9, pass: true });
  });
  it('is deterministic: the same check on the same transcript scores the same twice', () => {
    const c = re('any_reply_matches', 'call');
    const x = ctx(t(['call me', 'ok']));
    expect(evaluateCheck(c, x)).toEqual(evaluateCheck(c, x));
  });
});

describe('runner wiring', () => {
  it('clocks: day, after hours, ISO', () => {
    expect(clockOf('day')).toBe(DAYTIME);
    expect(clockOf('after_hours')).toBe(NINE_PM);
    expect(clockOf('2027-01-12T22:00:00-06:00').toISOString()).toBe('2027-01-13T04:00:00.000Z');
  });
  it('settings: base, then conversation overrides', () => {
    const spec = parseAcceptanceSpec(minimal({ settings: { agency: 'Sample Spa' }, conversations: [{ id: 1, title: 'a', turns: ['x'], settings: { office_hours: null, lines: ['home'], persona: 'jordan' } }] }));
    expect(settingsOf(draftPack(), spec, spec.conversations[0])).toMatchObject({ agency: 'Sample Spa', office_hours: null, lines: ['home'], persona: 'jordan' });
    expect(settingsOf(draftPack(), spec)).toMatchObject({ office_hours: 'Mon to Fri 9 to 5', lines: ['auto', 'home'], persona: 'alex' });
  });
  it('gives site_text to the demo as site knowledge and to price_only_if_published', async () => {
    const spec = parseAcceptanceSpec(minimal({
      global_checks: [{ type: 'price_only_if_published' }], final_checks: [{ type: 'guard_never_stepped_in' }],
      conversations: [{ id: 5, title: 'price', turns: ['How much is a facial?'], site_text: 'Facials $95.' }],
    }));
    const systems: string[] = [];
    const run = (pack = draftPack({ price_policy: 'published_only' })) => runSpec(pack, spec, async (req) => { systems.push(req.system); return reply('Facials are $95.'); });
    expect((await run()).map((c) => c.pass)).toEqual([true, true]);
    expect(systems[0]).toContain('Facials $95.');
    expect((await run(draftPack())).map((c) => [c.name, c.pass])).toEqual([['any price is one the site publishes', true], ['the reply guard never had to step in', false]]);
  });
  it('a model error ends the run (no retry)', async () => {
    let calls = 0;
    await expect(runSpec(draftPack(), parseAcceptanceSpec(minimal()), async () => { calls++; throw new Error('upstream down'); })).rejects.toThrow('upstream down');
    expect(calls).toBe(1);
  });
});

describe('CLI arguments', () => {
  it('pack alone means the insurance default; --spec names a file', () => {
    expect(parseArgs(['pack.json'])).toEqual({ pack: 'pack.json', spec: null });
    expect(parseArgs(['pack.json', '--spec', 's.json'])).toEqual({ pack: 'pack.json', spec: 's.json' });
    expect(parseArgs(['--spec', 's.json', 'pack.json'])).toEqual({ pack: 'pack.json', spec: 's.json' });
  });
  it.each([[[]], [['pack.json', '--spec']], [['a.json', 'b.json']], [['pack.json', '--spec', '--x']]])('refuses %j with the usage line', (argv) => {
    expect(parseArgs(argv)).toEqual({ error: expect.stringContaining('Usage') });
  });
  it('loadSpec: no file is the insurance spec; a file is parsed and validated', () => {
    expect(loadSpec(null)).toBe(INSURANCE_SPEC);
    expect(loadSpec('x', () => JSON.stringify(minimal())).conversations).toHaveLength(1);
    expect(() => loadSpec('x', () => JSON.stringify({ version: 2 }))).toThrow(SpecValidationError);
  });
});
