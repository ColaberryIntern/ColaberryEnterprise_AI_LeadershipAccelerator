import { acceptToolRequest } from '../../agentDomain/toolRequestContract';
import { allCapabilities } from '../../agentDomain/capabilityRecord';
import { changeRecord, MESSAGE_MAX, newIssues, resubmitWith, splitMessages, waitingOnIntern,
  type GateVerdict, type LockedRequest, type ResubmitDeps } from '../requestResubmit';

/**
 * CC-20261201-4x3a T005: Update & resubmit. A fake transaction records every write and commits nothing when the flow
 * throws. The tool form is judged by the REAL filing gate (acceptToolRequest) with fixed rosters, so a rule filing
 * enforces is enforced here too.
 */
const AGENT = '11111111-2222-3333-4444-555555555555';
const CAPS = allCapabilities().map((c) => c.capability_id);
const FORM: Record<string, unknown> = {
  change_request_id: 'r1', agent_id: AGENT, domain_key: 'marketing', tool_name: 'read_skool_signal_feed',
  purpose: 'Read the Skool community feed so the agent can spot questions worth answering.',
  reads: ['Skool community posts for the last 7 days'], produces: ['A ranked list of posts worth a reply'], capability_id: CAPS[0],
  task_unblocked: 'STORY-004, the daily signal triage pass.', task_key: 'daily_signal_triage',
  manual_today: 'I open Skool and scroll the feed every morning.', acts_on_output: 'sohail@colaberry.com',
  judged_threshold: 'Sohail replies to at least 3 of the 5 posts it ranks highest, each weekday.',
  judged_measured_from: 'The reply timestamps already stored on interaction_outcomes.', tried_in_product: 'not_built',
  missing_from_product: 'Nothing in the app reads Skool at all; there is no feed view to open.', needed_by: '2026-11-30',
  run_frequency: 'daily', touches: ['Skool API (read only)', 'interaction_outcomes'], environment: 'sandbox',
  read_datasets: ['interaction_outcomes'], inputs: ['A community id', 'A lookback window in days'], writes: false,
};
const realGate = async (detail: Record<string, unknown>, domainKey: string): Promise<GateVerdict> => {
  const v = acceptToolRequest({ detail: detail as never, domainKey, knownCapabilityIds: CAPS, ownedAgentIds: [AGENT],
    knownDatasets: ['interaction_outcomes', 'leads'], knownActorEmails: ['Sohail@Colaberry.com', 'ali@colaberry.com'] });
  return v.ok ? { ok: true, detail: v.detail as unknown as Record<string, unknown> } : { ok: false, issues: v.issues };
};

const SENT_BACK: LockedRequest = { id: 'r1', kind: 'tool', status: 'submitted', title: 'CRM read', description: 'old text',
  requested_by_identity: 'om-v', domain_key: 'marketing', last_verb: 'send_back', team_wrote_last: false, requester_after_decision: false };

function world(row: LockedRequest | null = SENT_BACK, detail: Record<string, unknown> | null = FORM, opts: { failOn?: string } = {}) {
  const committed: Array<[string, unknown]> = [];
  const deps: ResubmitDeps = {
    identitiesOf: jest.fn(async (email: string) => (email === 'v@x.com' ? ['om-v'] : ['om-ali'])),
    gateTool: jest.fn(realGate),
    inTransaction: async (fn) => {
      const pending: Array<[string, unknown]> = [];
      const step = (name: string, v: unknown) => { if (opts.failOn === name) throw new Error(`${name} failed`); pending.push([name, v]); };
      const out = await fn({
        lockRequest: async () => row,
        loadDetail: async () => detail,
        updateRequest: async (_id, f) => step('updateRequest', f),
        updateDetail: async (_id, f) => step('updateDetail', f),
        addMessages: async (_id, author, bodies) => step('addMessages', { author, bodies }),
      });
      committed.push(...pending); // only reached when fn did not throw: a throw commits nothing
      return out;
    },
  };
  return { deps, committed };
}

describe('resubmitWith', () => {
  it('the control: the fixture form passes the real filing gate as it stands', async () => {
    expect((await realGate(FORM, 'marketing')).ok).toBe(true);
  });

  it('edits text and the form in place, writes the gate-normalized values, and records old and new in ONE requester message', async () => {
    const { deps, committed } = world();
    const out = await resubmitWith('r1', 'v@x.com', { description: 'new text',
      tool_request: { purpose: 'Read the Skool feed and rank the posts worth a reply.', reads: ['Skool posts', 'Skool comments'], acts_on_output: 'SOHAIL@colaberry.com' } }, deps);
    expect(out).toEqual({ kind: 'resubmitted', changed: ['description', 'purpose', 'reads', 'acts_on_output'], parts: 1 });
    expect(committed.map((c) => c[0])).toEqual(['updateRequest', 'updateDetail', 'addMessages']);
    expect(committed[0][1]).toEqual({ description: 'new text' });
    // The roster's spelling, as filing stores it.
    expect(committed[1][1]).toEqual({ purpose: 'Read the Skool feed and rank the posts worth a reply.', reads: ['Skool posts', 'Skool comments'], acts_on_output: 'Sohail@Colaberry.com' });
    const msg = committed[2][1] as { author: string; bodies: string[] };
    expect(msg.author).toBe('om-v');
    expect(msg.bodies[0]).toContain('Description\n  was: old text\n  now: new text');
    expect(msg.bodies[0]).toContain('Reads\n  was: Skool community posts for the last 7 days\n  now: Skool posts, Skool comments');
  });

  it('the filing rules refuse a bad edit with 400-class `invalid` and nothing written', async () => {
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ task_key: 'Bad Key!' }, /./],
      [{ capability_id: 'no_such_capability_anywhere' }, /./],
      [{ needed_by: '2026-13-45' }, /./],
      [{ tool_name: 'read_crm and send_gmail' }, /./],
      [{ acts_on_output: 'nobody@nowhere.example' }, /./],
      [{ writes: true }, /./], // writing tools must declare their side effects and reversibility
    ];
    for (const [edit, msg] of bad) {
      const { deps, committed } = world();
      const out = await resubmitWith('r1', 'v@x.com', { tool_request: edit as never }, deps);
      expect(out.kind).toBe('invalid'); expect('message' in out && out.message).toMatch(msg);
      expect(committed).toEqual([]);
    }
  });

  it('a rule the OLD form already breaks does not trap the intern; only what the edit breaks refuses', async () => {
    const old = { ...FORM, environment: null }; // e.g. a field made required after this request was filed
    expect((await realGate(old, 'marketing')).ok).toBe(false);
    const { deps, committed } = world(SENT_BACK, old);
    expect((await resubmitWith('r1', 'v@x.com', { tool_request: { purpose: 'A clearer purpose for the feed reader tool.' } }, deps)).kind).toBe('resubmitted');
    expect(committed.find((c) => c[0] === 'updateDetail')?.[1]).toEqual({ purpose: 'A clearer purpose for the feed reader tool.' });
  });

  it('editing a field the old form already broke to ANOTHER bad value is refused (the old problem is no cover)', async () => {
    const old = { ...FORM, acts_on_output: 'left@colaberry.com' };
    expect((await realGate(old, 'marketing')).ok).toBe(false);
    const { deps, committed } = world(SENT_BACK, old);
    expect((await resubmitWith('r1', 'v@x.com', { tool_request: { acts_on_output: 'nobody@nowhere.example' } }, deps)).kind).toBe('invalid');
    expect(committed).toEqual([]);
  });

  it('switching writes off clears the side-effect answers, as filing would, and records them', async () => {
    const writing = { ...FORM, writes: true, side_effects: 'Posts a reply on Skool.', reversible: true, reversibility_note: 'Delete the reply.' };
    expect((await realGate(writing, 'marketing')).ok).toBe(true);
    const { deps, committed } = world(SENT_BACK, writing);
    const out = await resubmitWith('r1', 'v@x.com', { tool_request: { writes: false } }, deps);
    expect(out).toMatchObject({ kind: 'resubmitted', changed: ['writes', 'side_effects', 'reversible', 'reversibility_note'] });
    expect(committed.find((c) => c[0] === 'updateDetail')?.[1]).toEqual({ writes: false, side_effects: null, reversible: null, reversibility_note: null });
  });

  it('a change request edits its title / description only; a tool form on it is refused (nothing written)', async () => {
    const change = { ...SENT_BACK, kind: 'change', last_verb: null, team_wrote_last: true };
    const a = world(change);
    expect((await resubmitWith('r1', 'v@x.com', { title: 'Sales list empty' }, a.deps)).kind).toBe('resubmitted');
    expect(a.deps.gateTool).not.toHaveBeenCalled();
    const b = world(change);
    expect((await resubmitWith('r1', 'v@x.com', { tool_request: { purpose: 'x' } }, b.deps)).kind).toBe('invalid');
    expect(b.committed).toEqual([]);
  });

  it('refusals write nothing: not the requester, not waiting on them, nothing changed, no such request', async () => {
    const cases: Array<[ReturnType<typeof world>, string, object, string]> = [
      [world(), 'ali@colaberry.com', { description: 'x' }, 'not_requester'],
      [world({ ...SENT_BACK, last_verb: null }), 'v@x.com', { description: 'x' }, 'not_waiting'],
      [world({ ...SENT_BACK, status: 'approved' }), 'v@x.com', { description: 'x' }, 'not_waiting'],
      [world(), 'v@x.com', { description: ' old text ', tool_request: { reads: ['Skool community posts for the last 7 days'] } }, 'nothing_changed'],
      [world(null), 'v@x.com', { description: 'x' }, 'not_found'],
    ];
    for (const [w, who, input, kind] of cases) {
      expect((await resubmitWith('r1', who, input, w.deps)).kind).toBe(kind);
      expect(w.committed).toEqual([]);
    }
  });

  it('a second identical resubmit is refused, because the first handed it back (no double message)', async () => {
    const { deps } = world({ ...SENT_BACK, requester_after_decision: true });
    expect((await resubmitWith('r1', 'v@x.com', { description: 'new text' }, deps)).kind).toBe('not_waiting');
  });

  it('a database failure mid-way rolls everything back and propagates', async () => {
    const { deps, committed } = world(SENT_BACK, FORM, { failOn: 'addMessages' });
    await expect(resubmitWith('r1', 'v@x.com', { description: 'new text' }, deps)).rejects.toThrow('addMessages failed');
    expect(committed).toEqual([]);
  });
});

describe('waitingOnIntern / newIssues / changeRecord / splitMessages', () => {
  it('the gate is the board stage rule', () => {
    expect(waitingOnIntern(SENT_BACK)).toBe(true);
    expect(waitingOnIntern({ ...SENT_BACK, team_wrote_last: true, last_verb: null })).toBe(true);
    expect(waitingOnIntern({ ...SENT_BACK, last_verb: null })).toBe(false);
  });
  it('newIssues keeps only rules the edit introduced', () => {
    const before: GateVerdict = { ok: false, issues: [{ rule: 'environment_missing', detail: 'a' }] };
    const after: GateVerdict = { ok: false, issues: [{ rule: 'environment_missing', detail: 'a' }, { rule: 'task_key_malformed', detail: 'b' }] };
    expect(newIssues(before, after)).toEqual([{ rule: 'task_key_malformed', detail: 'b' }]);
    expect(newIssues(before, { ok: true, detail: {} })).toEqual([]);
  });
  it('blank, empty and yes/no values are named, not left out', () => {
    expect(changeRecord([{ field: 'description', was: null, now: 'x' }, { field: 'inputs', was: [], now: ['a'] }, { field: 'writes', was: false, now: true }]))
      .toBe('Updated and resubmitted.\n\nDescription\n  was: (blank)\n  now: x\n\nInputs\n  was: (none)\n  now: a\n\nWrites?\n  was: no\n  now: yes');
  });
  it('a long record is split into numbered parts, EVERY part within the limit (10+ parts too), nothing lost', () => {
    for (const size of [6000, 45_000]) {
      const text = changeRecord([{ field: 'description', was: 'a'.repeat(size), now: 'b'.repeat(size) }]);
      const parts = splitMessages(text);
      expect(parts.length).toBeGreaterThan(1);
      if (size === 45_000) expect(parts.length).toBeGreaterThanOrEqual(10);
      for (const p of parts) expect(p.length).toBeLessThanOrEqual(MESSAGE_MAX);
      expect(parts[parts.length - 1]).toMatch(new RegExp(`^Updated and resubmitted\\. \\(part ${parts.length} of ${parts.length}\\)\\n`));
      expect(parts.map((p) => p.replace(/^.*\n/, '')).join('')).toBe(text);
    }
    expect(splitMessages('short')).toEqual(['short']);
  });
});
