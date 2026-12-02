import { changeRecord, MESSAGE_MAX, resubmitWith, splitMessages, waitingOnIntern, type LockedRequest, type ResubmitDeps } from '../requestResubmit';

/** CC-20261201-4x3a T005: Update & resubmit. A fake transaction records every write, and rolls back on a throw. */
const SENT_BACK: LockedRequest = { id: 'r1', kind: 'tool', status: 'submitted', title: 'CRM read', description: 'old text',
  requested_by_identity: 'om-v', last_verb: 'send_back', team_wrote_last: false, requester_after_decision: false };

function world(row: LockedRequest | null = SENT_BACK, detail: Record<string, unknown> | null = { tool_name: 'crm_read', purpose: 'Read', reads: ['crm'] },
  opts: { failOn?: string } = {}) {
  const committed: Array<[string, unknown]> = [];
  const deps: ResubmitDeps = {
    identitiesOf: jest.fn(async (email: string) => (email === 'v@x.com' ? ['om-v'] : ['om-ali'])),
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
  it('edits text and the form in place and records old and new of every change in ONE message from the requester', async () => {
    const { deps, committed } = world();
    const out = await resubmitWith('r1', 'v@x.com', { description: 'new text', tool_request: { purpose: 'Read the CRM', reads: ['crm', 'calendar'] } }, deps);
    expect(out).toEqual({ kind: 'resubmitted', changed: ['description', 'purpose', 'reads'], parts: 1 });
    expect(committed.map((c) => c[0])).toEqual(['updateRequest', 'updateDetail', 'addMessages']);
    expect(committed[0][1]).toEqual({ description: 'new text' });
    expect(committed[1][1]).toEqual({ purpose: 'Read the CRM', reads: ['crm', 'calendar'] });
    const msg = committed[2][1] as { author: string; bodies: string[] };
    expect(msg.author).toBe('om-v');
    expect(msg.bodies[0]).toContain('Description\n  was: old text\n  now: new text');
    expect(msg.bodies[0]).toContain('Reads\n  was: crm\n  now: crm, calendar');
  });

  it('a change request edits its title / description only; a tool form on it is refused (nothing written)', async () => {
    const change = { ...SENT_BACK, kind: 'change', last_verb: null, team_wrote_last: true };
    const a = world(change);
    expect((await resubmitWith('r1', 'v@x.com', { title: 'Sales list empty' }, a.deps)).kind).toBe('resubmitted');
    const b = world(change);
    expect((await resubmitWith('r1', 'v@x.com', { tool_request: { purpose: 'x' } }, b.deps)).kind).toBe('invalid');
    expect(b.committed).toEqual([]);
  });

  it('refusals write nothing: not the requester, not waiting on them, nothing changed, no such request', async () => {
    const cases: Array<[ReturnType<typeof world>, string, object, string]> = [
      [world(), 'ali@colaberry.com', { description: 'x' }, 'not_requester'],
      [world({ ...SENT_BACK, last_verb: null }), 'v@x.com', { description: 'x' }, 'not_waiting'],
      [world({ ...SENT_BACK, status: 'approved' }), 'v@x.com', { description: 'x' }, 'not_waiting'],
      [world(), 'v@x.com', { description: ' old text ', tool_request: { reads: ['crm'] } }, 'nothing_changed'],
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
    const { deps, committed } = world(SENT_BACK, undefined, { failOn: 'addMessages' });
    await expect(resubmitWith('r1', 'v@x.com', { description: 'new text' }, deps)).rejects.toThrow('addMessages failed');
    expect(committed).toEqual([]);
  });
});

describe('waitingOnIntern / changeRecord / splitMessages', () => {
  it('the gate is the board stage rule', () => {
    expect(waitingOnIntern(SENT_BACK)).toBe(true);
    expect(waitingOnIntern({ ...SENT_BACK, team_wrote_last: true, last_verb: null })).toBe(true);
    expect(waitingOnIntern({ ...SENT_BACK, last_verb: null })).toBe(false);
  });
  it('blank and empty values are named, not left out', () => {
    expect(changeRecord([{ field: 'description', was: null, now: 'x' }, { field: 'inputs', was: [], now: ['a'] }]))
      .toBe('Updated and resubmitted.\n\nDescription\n  was: (blank)\n  now: x\n\nInputs\n  was: (none)\n  now: a');
  });
  it('a record longer than one message is split into numbered parts, each within the limit, with nothing lost', () => {
    const text = changeRecord([{ field: 'description', was: 'a'.repeat(6000), now: 'b'.repeat(6000) }]);
    const parts = splitMessages(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(parts[0]).toMatch(/^Updated and resubmitted\. \(part 1 of \d+\)\n/);
    expect(parts.map((p) => p.replace(/^.*\n/, '')).join('')).toBe(text);
    expect(splitMessages('short')).toEqual(['short']);
  });
});
