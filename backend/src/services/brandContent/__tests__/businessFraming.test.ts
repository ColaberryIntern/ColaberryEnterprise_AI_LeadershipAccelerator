import { checkFraming, countNextSteps, framingRefusal, partPresent, type FramingFields } from '../businessFraming';
import { parseDraft } from '../draftPrompt';
import { isVideoSlot, videoCta } from '../drafter';

/** BE5.4 (BCE-14): every video post carries the business problem, who has it, the split and exactly one next step. */

const CTAS = ['We build one of these live every Monday. Join the next one.', 'Want this mapped for your own workflow? Start with our AI interview.'];
const FIELDS: FramingFields = {
  business_problem: 'Our team re-keys every intake form by hand.',
  who_has_it: 'Operations leads at 20 to 200 person companies',
  agent_does: 'reads the form and files it',
  person_keeps: 'approves anything over the limit',
};
const LINES = {
  problem: 'Our team re-keys every intake form by hand.',
  who: 'Operations leads at 20 to 200 person companies lose two days a week to it.',
  built: "In Monday's build we rebuilt the intake step in 40 minutes.",
  agent: 'The agent does: reads the form and files it.',
  person: 'A person keeps: approves anything over the limit.',
  cta: CTAS[1],
};
const body = (over: Partial<Record<keyof typeof LINES, string | null>> = {}): string =>
  (Object.keys(LINES) as Array<keyof typeof LINES>).map((k) => (k in over ? over[k] : LINES[k])).filter((l): l is string => !!l).join('\n');

describe('checkFraming', () => {
  it('a complete video post passes with exactly one next step', () => {
    expect(checkFraming(body(), FIELDS, CTAS)).toEqual({ ok: true, missing: [], next_steps: 1, problems: [] });
  });

  it.each([
    ['problem', 'business_problem', /business problem/],
    ['who', 'who_has_it', /who has it/],
    ['agent', 'split', /"The agent does: \.\.\." line/],
    ['person', 'split', /"A person keeps: \.\.\." line/],
    ['cta', 'one_next_step', /one next step/],
  ] as const)('without the %s line it fails and names %s', (line, part, says) => {
    const r = checkFraming(body({ [line]: null }), FIELDS, CTAS);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual([part]);
    expect(r.problems.join(' ')).toMatch(says);
  });

  it('two calls to action fail, even when every part is there', () => {
    const r = checkFraming(`${body()}\n${CTAS[0]}`, FIELDS, CTAS);
    expect(r).toMatchObject({ ok: false, missing: [], next_steps: 2 });
    expect(r.problems).toEqual(['2 calls to action: a video post keeps exactly one next step.']);
  });

  it('a call to action that is not the program\'s own copy still counts ("DM me"), so it is two', () => {
    expect(checkFraming(body({ built: "In Monday's build we rebuilt it. DM me for the template." }), FIELDS, CTAS)).toMatchObject({ ok: false, next_steps: 2 });
  });

  it('two calls to action on ONE line are still two; the program\'s own two-sentence CTA is one', () => {
    expect(countNextSteps('Join us Thursday. Book a call today.', [])).toBe(2);
    expect(countNextSteps(CTAS[0], CTAS)).toBe(1);
    expect(countNextSteps(`${CTAS[1]} ${CTAS[1]}`, CTAS)).toBe(2);
  });

  it('the split lines are never counted as a next step, even with a CTA word in them', () => {
    expect(countNextSteps(body({ person: 'A person keeps: decides who to reach out to.' }), CTAS)).toBe(1); // 'reach out' is a CTA phrase
    expect(countNextSteps('A person keeps: decides who to reach out to.', [])).toBe(0);
  });

  it('a label with nothing after it is not a split line', () => {
    expect(checkFraming(body({ person: 'A person keeps:' }), FIELDS, CTAS).missing).toEqual(['split']);
  });

  it('Ali may reword a line and still pass; deleting its words fails', () => {
    expect(partPresent(FIELDS.business_problem, 'Every intake form gets re-keyed by our team, by hand.')).toBe(true);
    expect(partPresent(FIELDS.business_problem, 'Paperwork is slow.')).toBe(false);
    expect(partPresent('', 'anything')).toBe(false); // an empty field never counts as present
  });

  it('no framing fields at all: the problem and who are both named', () => {
    expect(checkFraming(body(), null, CTAS).missing).toEqual(['business_problem', 'who_has_it']);
  });
});

describe('framingRefusal (approval time)', () => {
  const meta = (over: Record<string, unknown> = {}) => ({ draft: { video: true, framing: { fields: FIELDS, cta_texts: CTAS }, ...over } });
  it('a post that is not a video draft is never refused here', () => {
    expect(framingRefusal('anything', { draft: { video: false } })).toBeNull();
    expect(framingRefusal('anything', {})).toBeNull();
    expect(framingRefusal('anything', null)).toBeNull();
  });
  it('a complete video draft passes; an edit that drops the split is refused, naming it', () => {
    expect(framingRefusal(body(), meta())).toBeNull();
    expect(framingRefusal(body({ agent: null, person: null }), meta())).toMatch(/^This video post is missing the split \(what the agent does and what a person keeps\)\./);
  });
  it('two next steps are refused even with nothing missing', () => {
    expect(framingRefusal(`${body()}\n${CTAS[0]}`, meta())).toMatch(/^This video post needs exactly one next step\. 2 calls to action/);
  });
});

describe('the drafter\'s video contract', () => {
  const reply = (framing?: unknown) => JSON.stringify({ title: 't', body: body({ cta: null }), hashtags: [], sources: [], ...(framing ? { framing } : {}) });
  it('a video reply without framing is a named failure (so the drafter asks once to fix it)', () => {
    expect(parseDraft(reply(), { video: true })).toEqual({ ok: false, problems: ['framing: required for a video post (business_problem, who_has_it, agent_does, person_keeps)'] });
    expect(parseDraft(reply(), {}).ok).toBe(true); // a text slot does not need it
    expect(parseDraft(reply(FIELDS), { video: true }).ok).toBe(true);
  });
  it('a video slot is its grid format, its fallback, or needs_media', () => {
    expect(isVideoSlot({ format: 'video', fallback_format: null, state: 'planned' })).toBe(true);
    expect(isVideoSlot({ format: 'image', fallback_format: 'image', state: 'drafted' })).toBe(true);
    expect(isVideoSlot({ format: 'text', fallback_format: null, state: 'planned' })).toBe(false);
  });
  it('the one next step: the slot\'s audience, else learner on a build slot and business elsewhere', () => {
    expect(videoCta({ cta_audience: 'business', pillar: 'build' })).toBe('business');
    expect(videoCta({ cta_audience: 'none', pillar: 'build' })).toBe('learner');
    expect(videoCta({ cta_audience: 'by_clip', pillar: 'teardown' })).toBe('business');
    expect(videoCta({ cta_audience: null, pillar: 'proof_offer' })).toBe('business');
  });
});
