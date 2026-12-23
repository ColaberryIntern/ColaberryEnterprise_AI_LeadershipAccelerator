import { GrantReadyRefused, completeGrantReady, gradeReady, listGrantReady, type GrantReadyDeps, type ReadyRow } from '../grantReady';

/** CC-20261222-tmag: a tool approved to build comes back to the approver once it is in the build; one action confirms, grants, enables. */
const NOW = new Date('2026-12-22T15:00:00Z');
const ALI = 'ali@colaberry.com';

function row(over: Partial<ReadyRow> = {}): ReadyRow {
  return {
    id: 'a3d013b3-f1f0-45b7-98d4-626994b94d86', title: 'Tool for Maru: design_token_drift_scan', requestedBy: 'mihret@example.com',
    domainKey: 'product_experience', agentId: '7b72d4ed-0876-40a6-9571-78473ace091f', agentName: 'ProductExperienceDomainAgent',
    toolName: 'design_token_drift_scan', capabilityId: 'product_experience.design_token_drift_audit', environment: 'sandbox', datasets: [],
    judgedThreshold: 'matches the hand count', lastVerb: 'approve_to_build', status: 'approved', kind: 'tool', toolsGranted: [],
    agentEnabled: false, ticketUrl: 'https://app.basecamp.com/3945211/buckets/24865175/todos/10610777448', ...over,
  };
}

/** An in-memory world the three writes really change, so a replay sees the first run's effects. */
function world(r: ReadyRow, opts: { role?: string | null; confirmed?: string[]; registered?: string[]; refuseConfirm?: boolean } = {}) {
  const state = { row: { ...r }, confirmed: new Set(opts.confirmed ?? []), calls: [] as string[] };
  const deps: GrantReadyDeps = {
    loadRows: async (id) => (id && id !== state.row.id ? [] : [{ ...state.row, toolsGranted: [...state.row.toolsGranted] }]),
    registeredTools: () => opts.registered ?? ['design_token_drift_scan'],
    confirmedIds: async () => [...state.confirmed],
    roleOf: async () => (opts.role === undefined ? 'super_admin' : opts.role),
    confirm: async ({ capabilityId }) => {
      state.calls.push('confirm');
      if (opts.refuseConfirm) { const e = new Error('refused'); e.name = 'CapabilityConfirmationRefusedError'; throw e; }
      state.confirmed.add(capabilityId);
    },
    grant: async ({ toolName }) => {
      state.calls.push('grant');
      const had = state.row.toolsGranted.includes(toolName);
      if (!had) state.row.toolsGranted.push(toolName);
      return { unchanged: had };
    },
    enable: async () => { state.calls.push('enable'); state.row.agentEnabled = true; },
  };
  return { state, deps };
}
const EVIDENCE = { kind: 'Builder acceptance evidence reviewed', source: 'https://app.basecamp.com/x', observed_at: '2026-12-22', evaluated_by: ALI, summary: 'ok' };

describe('gradeReady', () => {
  it('shows an approved-to-build tool request once its tool is in the build, with all three steps open', () => {
    const item = gradeReady(row(), ['design_token_drift_scan'], new Set(), ALI, NOW)!;
    expect(item.steps).toEqual({ confirmed: false, granted: false, enabled: false });
    expect(item.evidenceDraft).toMatchObject({ source: row().ticketUrl, observed_at: '2026-12-22', evaluated_by: ALI });
  });
  it('hides it while the tool is not built yet: there is nothing to grant', () => {
    expect(gradeReady(row(), ['something_else'], new Set(), ALI, NOW)).toBeNull();
  });
  it('hides anything not approved to build: assigned an existing tool, a change request, not approved', () => {
    expect(gradeReady(row({ lastVerb: 'assign_existing_tool' }), ['design_token_drift_scan'], new Set(), ALI, NOW)).toBeNull();
    expect(gradeReady(row({ kind: 'change' }), ['design_token_drift_scan'], new Set(), ALI, NOW)).toBeNull();
    expect(gradeReady(row({ status: 'submitted' }), ['design_token_drift_scan'], new Set(), ALI, NOW)).toBeNull();
  });
  it('hides it once confirmed, granted and switched on; keeps it while any one of the three is open', () => {
    const cap = row().capabilityId;
    expect(gradeReady(row({ toolsGranted: ['design_token_drift_scan'], agentEnabled: true }), ['design_token_drift_scan'], new Set([cap]), ALI, NOW)).toBeNull();
    expect(gradeReady(row({ toolsGranted: ['design_token_drift_scan'] }), ['design_token_drift_scan'], new Set([cap]), ALI, NOW)!.steps)
      .toEqual({ confirmed: true, granted: true, enabled: false });
  });
  it('a missing ticket link falls back to the request id as the evidence source, never to an empty string', () => {
    expect(gradeReady(row({ ticketUrl: null }), ['design_token_drift_scan'], new Set(), ALI, NOW)!.evidenceDraft.source).toContain('tool request');
  });
});

describe('listGrantReady', () => {
  it('returns only ready requests', async () => {
    const { deps } = world(row());
    expect((await listGrantReady(ALI, deps, NOW)).map((i) => i.toolName)).toEqual(['design_token_drift_scan']);
    expect(await listGrantReady(ALI, world(row(), { registered: [] }).deps, NOW)).toEqual([]);
  });
});

describe('completeGrantReady', () => {
  it('happy path: confirm, grant, enable, in that order', async () => {
    const { state, deps } = world(row());
    expect(await completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW)).toEqual({ id: row().id, confirmed: 'recorded', granted: 'recorded', enabled: 'recorded' });
    expect(state.calls).toEqual(['confirm', 'grant', 'enable']);
  });
  it('idempotent: a second run after a full one is refused as not ready and writes nothing', async () => {
    const { state, deps } = world(row());
    await completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW);
    state.calls.length = 0;
    await expect(completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW)).rejects.toMatchObject({ status: 409, errorClass: 'NotGrantReady' });
    expect(state.calls).toEqual([]);
  });
  it('resumes a partial state: an already-confirmed capability is not confirmed twice', async () => {
    const { state, deps } = world(row(), { confirmed: [row().capabilityId] });
    expect(await completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW)).toMatchObject({ confirmed: 'already', granted: 'recorded', enabled: 'recorded' });
    expect(state.calls).toEqual(['grant', 'enable']);
  });
  it('refuses anyone who is not a Super Admin, by name, before any write (an approver like Kes included)', async () => {
    for (const role of ['admin', null]) {
      const { state, deps } = world(row(), { role });
      const err = await completeGrantReady(row().id, 'kes@colaberry.com', EVIDENCE, deps, NOW).catch((e) => e);
      expect(err).toBeInstanceOf(GrantReadyRefused);
      expect(err.status).toBe(403);
      expect(err.issues[0].rule).toBe('confirmer_not_super_admin');
      expect(state.calls).toEqual([]);
    }
  });
  it('a refused confirmation stops there: no grant, no enable', async () => {
    const { state, deps } = world(row(), { refuseConfirm: true });
    await expect(completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW)).rejects.toMatchObject({ name: 'CapabilityConfirmationRefusedError' });
    expect(state.calls).toEqual(['confirm']);
  });
  it('unknown id is 404; a tool not in the build is 409 and says so', async () => {
    await expect(completeGrantReady('00000000-0000-0000-0000-000000000000', ALI, EVIDENCE, world(row()).deps, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(completeGrantReady(row().id, ALI, EVIDENCE, world(row(), { registered: [] }).deps, NOW))
      .rejects.toThrow('not in the running build yet');
  });
  it('an already-enabled agent is not re-enabled (its autonomy level is left alone)', async () => {
    const { state, deps } = world(row({ agentEnabled: true }));
    expect(await completeGrantReady(row().id, ALI, EVIDENCE, deps, NOW)).toMatchObject({ enabled: 'already' });
    expect(state.calls).toEqual(['confirm', 'grant']);
  });
});
