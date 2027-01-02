/**
 * AF11.12 — the drafter's prompt and normalizer.
 *
 * The load-bearing test here is `every contract field reaches the prompt`. Ali's promise was that
 * the button fills the request in; the way that quietly stops being true is a field added to the
 * contract that the prompt never learned about, so the AI stops filling it and the builder gets a
 * refusal about a field the draft never offered to write.
 *
 * The compile-time pin in `toolRequestContract.ts` catches a field missing from the runtime LIST.
 * This catches a field missing from the PROMPT, which is a different drift with the same symptom.
 */
import {
  BLOCKS_THE_DRAFTER_MUST_NOT_WRITE,
  buildDraftMessages,
  draftTitle,
  nameCataloguedReads,
  normalizeDraft,
  normalizePackageDraft,
  type DraftContext,
} from '../toolRequestDrafter';
import { readsAsAThreshold, TOOL_REQUEST_DETAIL_FIELDS } from '../toolRequestContract';

const CONTEXT: DraftContext = {
  domainKey: 'marketing',
  agentId: 'agent-1',
  agentDisplayName: 'Ava',
  capabilities: [
    { capability_id: 'cap_landing_page', name: 'Draft a landing page' },
    { capability_id: 'cap_ad_rotation', name: 'Rotate ad creative' },
  ],
  datasets: ['leads', 'campaign_variants'],
  actors: ['sarbjit@colaberry.com'],
};

function userText(args: Parameters<typeof buildDraftMessages>[0]): string {
  const msgs = buildDraftMessages(args);
  return msgs.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
}

describe('the prompt is built FROM the contract', () => {
  it('names every field the contract accepts', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT });
    const missing = TOOL_REQUEST_DETAIL_FIELDS.filter((f) => !text.includes(f));
    // Named rather than counted, so a failure says which field fell out.
    expect(missing).toEqual([]);
  });

  it('describes what a field MEANS and never which are required', () => {
    // The contract is the only authority on completeness. A prompt that taught the model which
    // fields are mandatory would be a second definition of "complete", kept in prose, drifting.
    const text = userText({ mode: 'suggest', context: CONTEXT }).toLowerCase();
    expect(text).not.toContain('required field');
    expect(text).not.toContain('mandatory');
  });

  it('asks for each field in the shape the normalizer keeps', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT });
    for (const f of ['reads', 'produces', 'read_datasets', 'touches', 'inputs']) {
      expect(text).toContain(`- ${f} (array of strings):`);
    }
    expect(text).toContain('- writes (boolean):');
    expect(text).toContain('- judged_threshold (string):');
    expect(text).not.toContain('What it reads, as prose');
  });

  it('gives an example threshold the gate itself accepts', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT });
    const example = text.match(/- judged_threshold .*?"([^"]+)"/)?.[1] ?? '';
    expect(readsAsAThreshold(example)).toBe(true);
    expect(readsAsAThreshold('10')).toBe(false);
  });

  it('offers only the capabilities, datasets and people it was given', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT });
    expect(text).toContain('cap_landing_page');
    expect(text).toContain('leads');
    expect(text).toContain('sarbjit@colaberry.com');
    // Nothing invented from elsewhere in the platform.
    expect(text).not.toContain('cap_not_in_this_domain');
  });

  it('says to omit a list rather than invent one when a roster is empty', () => {
    const text = userText({
      mode: 'suggest',
      context: { ...CONTEXT, actors: [], datasets: [] },
    });
    expect(text).toContain('none available, omit acts_on_output');
    expect(text).toContain('none catalogued, use an empty list');
  });
});

describe('the two modes Ali described', () => {
  it('from_intent carries the builder’s own sentence', () => {
    const text = userText({
      mode: 'from_intent',
      intent: 'scan last week calls and flag the bad ones',
      context: CONTEXT,
    });
    expect(text).toContain('scan last week calls and flag the bad ones');
  });

  it('suggest asks it to pick one, and carries no intent', () => {
    const text = userText({ mode: 'suggest', intent: 'ignored', context: CONTEXT });
    expect(text).toContain('Propose ONE tool');
    expect(text).not.toContain('ignored');
  });

  it('tells it to omit agent_id when the domain has no agent', () => {
    const text = userText({
      mode: 'suggest',
      context: { ...CONTEXT, agentId: null, agentDisplayName: null },
    });
    expect(text).toContain('omit it, there is no agent');
  });
});

describe('normalizeDraft can only ever produce a shape the contract can read', () => {
  it('drops keys the contract does not have', () => {
    const out = normalizeDraft({ tool_name: 'call_scan', not_a_field: 'x', domain_key: 'marketing' });
    expect(out).toEqual({ tool_name: 'call_scan' });
  });

  it('OMITS an unresolvable field rather than writing null into it', () => {
    // Three fields are optional-but-NOT-nullable. Sending an explicit null is a shape error that
    // refuses the whole request with a message about a field the builder was never shown — the
    // bug AF11.11 caught before it shipped. So an unusable value means no key at all.
    const out = normalizeDraft({
      tool_name: 'call_scan',
      side_effects: null,
      reversible: null,
      writes: 'yes',
      purpose: '   ',
    });
    expect(Object.keys(out).sort()).toEqual(['tool_name']);
    expect('side_effects' in out).toBe(false);
    expect('writes' in out).toBe(false);
    expect('purpose' in out).toBe(false);
  });

  it('keeps a declared-but-empty list, because that is a real answer', () => {
    // "read today's snapshot" takes no inputs, and `inputs_undeclared` is a refusal while an
    // empty array is an answer. Flattening the two would turn a valid draft into a refusal.
    const out = normalizeDraft({ inputs: [], produces: [] });
    expect(out.inputs).toEqual([]);
    expect(out.produces).toEqual([]);
  });

  it('keeps booleans and trims strings', () => {
    const out = normalizeDraft({ writes: true, reversible: false, purpose: '  scan calls  ' });
    expect(out).toEqual({ writes: true, reversible: false, purpose: 'scan calls' });
  });

  it('strips non-strings out of a list instead of failing', () => {
    const out = normalizeDraft({ reads: ['calls', 42, null, '  leads  ', ''] });
    expect(out.reads).toEqual(['calls', 'leads']);
  });

  it('keeps a list field written as one string, as a single entry', () => {
    // Board request 36d39b8c: "reads" came back as prose, was dropped, and the gate then told the
    // builder to list what the tool reads.
    const out = normalizeDraft({
      reads: ' timeline_cards, for one week ',
      produces: 'Cards with titles and links',
    });
    expect(out.reads).toEqual(['timeline_cards, for one week']);
    expect(out.produces).toEqual(['Cards with titles and links']);
  });

  it('still omits a list field that is blank or not a list at all', () => {
    // An empty array would claim "it reads nothing", which nobody said.
    expect(normalizeDraft({ reads: '   ', produces: null, touches: { a: 1 }, inputs: 4 })).toEqual({});
  });

  it('keeps a number in a text field as text, and drops one that is not finite', () => {
    expect(normalizeDraft({ judged_threshold: 10 })).toEqual({ judged_threshold: '10' });
    expect(normalizeDraft({ judged_threshold: NaN })).toEqual({});
  });

  it('gives the same answer when run on its own output', () => {
    const once = normalizeDraft({ reads: 'timeline_cards', judged_threshold: 10, writes: false });
    expect(normalizeDraft(once)).toEqual(once);
  });

  it('survives rubbish', () => {
    expect(normalizeDraft(null)).toEqual({});
    expect(normalizeDraft('a string')).toEqual({});
    expect(normalizeDraft([1, 2, 3])).toEqual({});
  });
});

describe('draftTitle', () => {
  it('reads as a sentence about the tool', () => {
    expect(draftTitle({ tool_name: 'call_scan', purpose: 'Flag bad calls' }, 140))
      .toBe('call_scan: Flag bad calls');
  });

  it('truncates to the column the title actually has', () => {
    const t = draftTitle({ tool_name: 'x', purpose: 'y'.repeat(400) }, 40);
    expect(t.length).toBeLessThanOrEqual(40);
    expect(t.endsWith('…')).toBe(true);
  });

  it('never returns empty, because the parent request needs a title', () => {
    expect(draftTitle({}, 140)).toBe('Tool request');
  });
});

/**
 * AF11.13 — the drafter also writes the case for deciding the request.
 *
 * The test that matters most here is the fabrication guard. `simulated_action` records a run that
 * really happened against real data, shown so a result is visible BEFORE a grant exists. A model
 * asked for it will write a fluent description of a run nobody performed, and that is invented
 * evidence sitting in the one block whose entire job is to be evidence. The prompt says not to;
 * the normalizer guarantees it.
 */
describe('AF11.13 the decision package', () => {
  it('asks for every block that is argument', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT, verbs: ['approve_to_build', 'deny'] });
    for (const block of [
      'executive_summary', 'problem', 'key_findings', 'options',
      'recommendation', 'recommendation_reason', 'impact',
      'risk_can_break', 'risk_cannot_break', 'steps_that_follow',
    ]) {
      expect(text).toContain(block);
    }
  });

  it('offers only the verbs it was given', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT, verbs: ['approve_to_build', 'deny'] });
    expect(text).toContain('approve_to_build, deny');
  });

  it('TELLS the model not to write the evidence blocks', () => {
    const text = userText({ mode: 'suggest', context: CONTEXT, verbs: [] });
    expect(text).toContain('DO NOT write simulated_action');
    expect(text).toContain('you have not run anything');
  });

  it('GUARANTEES it, by stripping them even when the model writes them anyway', () => {
    // A prompt is a request; a normalizer is a guarantee. This is the guarantee.
    const out = normalizePackageDraft({
      executive_summary: 'Three sentences.',
      simulated_action: 'I ran it against the last 90 days and found 12 bad calls.',
      simulated_against: 'calls table',
      simulated_at: '2026-11-17T12:00:00Z',
    });
    expect(out.executive_summary).toBe('Three sentences.');
    expect('simulated_action' in out).toBe(false);
    expect('simulated_against' in out).toBe(false);
    expect('simulated_at' in out).toBe(false);
  });

  it('every blocked block is actually blocked', () => {
    const raw: Record<string, unknown> = { problem: 'real' };
    for (const b of BLOCKS_THE_DRAFTER_MUST_NOT_WRITE) raw[b] = 'fabricated';
    const out = normalizePackageDraft(raw);
    for (const b of BLOCKS_THE_DRAFTER_MUST_NOT_WRITE) expect(b in out).toBe(false);
    expect(out.problem).toBe('real');
  });

  it('keeps findings with their source and drops the ones with no finding', () => {
    const out = normalizePackageDraft({
      key_findings: [
        { finding: '12 of 90 calls flagged', source: 'calls table, 90 days' },
        { finding: '   ', source: 'nowhere' },
        'not an object',
      ],
    });
    expect(out.key_findings).toEqual([
      { finding: '12 of 90 calls flagged', source: 'calls table, 90 days' },
    ]);
  });

  it('upper-cases option keys, so A and a are one option', () => {
    const out = normalizePackageDraft({
      options: [
        { key: 'a', summary: 'Build it', what_happens: 'x', verb: 'approve_to_build' },
        { key: 'B', summary: 'Use what we have', what_happens: 'y', verb: 'assign_existing_tool' },
      ],
    });
    expect((out.options as Array<{ key: string }>).map((o) => o.key)).toEqual(['A', 'B']);
  });

  it('survives rubbish without inventing a package', () => {
    expect(normalizePackageDraft(null)).toEqual({});
    expect(normalizePackageDraft('a string')).toEqual({});
    expect(normalizePackageDraft([1, 2])).toEqual({});
  });
});

describe('a catalogued table named under reads is also named as a dataset', () => {
  const DATASETS = ['leads', 'timeline_cards'];

  it('adds it when the model left the dataset list empty or out', () => {
    const reads = ['timeline_cards', 'class slide text in the platform code'];
    expect(nameCataloguedReads({ reads, read_datasets: [] }, DATASETS).read_datasets).toEqual(['timeline_cards']);
    expect(nameCataloguedReads({ reads }, DATASETS).read_datasets).toEqual(['timeline_cards']);
  });

  it('adds nothing on a near match, so the scope is never a guess', () => {
    const detail = { reads: ['timeline_cards table', 'timeline', 'Leads'], read_datasets: [] };
    expect(nameCataloguedReads(detail, DATASETS)).toEqual(detail);
  });

  it('keeps what the model chose and does not repeat it', () => {
    const detail = { reads: ['timeline_cards', 'timeline_cards', 'leads'], read_datasets: ['leads'] };
    const once = nameCataloguedReads(detail, DATASETS);
    expect(once.read_datasets).toEqual(['leads', 'timeline_cards']);
    expect(nameCataloguedReads(once, DATASETS)).toEqual(once);
  });

  it('leaves a draft alone when there are no reads or no catalog', () => {
    expect(nameCataloguedReads({}, DATASETS)).toEqual({});
    expect(nameCataloguedReads({ reads: ['leads'] }, [])).toEqual({ reads: ['leads'] });
  });
});
