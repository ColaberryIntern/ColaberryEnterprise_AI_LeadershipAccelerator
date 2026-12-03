import {
  AGREEMENT_STATUSES,
  emptyCounts,
  loadBuilderAgreements,
  nameVisibility,
  tallyStatuses,
  OPEN_REQUEST_LIMIT,
  type AgreementsDeps,
  type AnchorRow,
} from '../agentBuilderAgreements';

// Agent workspace R4. The service takes its reads through `AgreementsDeps`, so every case here runs
// with no database: the fixtures are shaped on real production rows read on 2026-12-03 (platform
// carries 2 approved, 2 submitted and 1 declined; 8 of the 12 domains carry none at all).

const anchor = (over: Partial<AnchorRow> = {}): AnchorRow => ({
  domain_key: 'platform',
  intended_builder: 'Quincy Nkwain Ninying',
  intended_builder_state: 'verified_active',
  ...over,
});

function deps(over: Partial<AgreementsDeps> = {}): AgreementsDeps {
  return {
    anchorsForAgent: async () => [anchor()],
    countsByStatus: async () => [
      { status: 'approved', n: 2 }, { status: 'submitted', n: 2 }, { status: 'declined', n: 1 },
    ],
    latestApproved: async () => ({
      title: 'View-only access to Curriculum Health and the Orchestration Health agent page',
      approvedBy: 'ali@colaberry.com',
      approvedAt: '2026-12-02T10:00:00.000Z',
    }),
    openRequests: async () => [
      { title: 'Ali: name the person who approves each run of the curriculum health scan', requestedAt: '2026-12-02T11:00:00.000Z' },
      { title: 'Ali: give a start date for building the approved read_curriculum_health_snapshots tool', requestedAt: '2026-12-02T11:05:00.000Z' },
    ],
    ...over,
  };
}

describe('tallyStatuses', () => {
  it('counts each of the four statuses', () => {
    expect(tallyStatuses([
      { status: 'approved', n: 2 }, { status: 'submitted', n: 2 }, { status: 'declined', n: 1 },
    ])).toEqual({ approved: 2, submitted: 2, declined: 1, withdrawn: 0 });
  });

  it('reports four zeros for a domain with no requests, rather than an empty map', () => {
    expect(tallyStatuses([])).toEqual(emptyCounts());
    expect(Object.keys(emptyCounts()).sort()).toEqual([...AGREEMENT_STATUSES].sort());
  });

  it('drops a status the enum does not know instead of folding it into a neighbour', () => {
    // A miscount that still looks like a total is worse than a total that visibly does not add up.
    const counts = tallyStatuses([{ status: 'approved', n: 1 }, { status: 'escalated', n: 7 }]);
    expect(counts.approved).toBe(1);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(1);
  });
});

describe('nameVisibility', () => {
  it('is none when no builder is named, whatever the caller holds', () => {
    expect(nameVisibility(null, true)).toBe('none');
    expect(nameVisibility('   ', true)).toBe('none');
  });

  it('separates "nobody is assigned" from "you may not see who"', () => {
    expect(nameVisibility('Quincy Nkwain Ninying', false)).toBe('withheld');
    expect(nameVisibility('Quincy Nkwain Ninying', true)).toBe('shown');
  });
});

describe('loadBuilderAgreements', () => {
  it('returns the domain, the builder and the agreement counts for a linked agent', async () => {
    const result = await loadBuilderAgreements('agent-1', { maySeeBuilderName: true }, deps());
    expect(result.linkState).toBe('linked');
    expect(result.domainKey).toBe('platform');
    expect(result.builderState).toBe('verified_active');
    expect(result.counts).toEqual({ approved: 2, submitted: 2, declined: 1, withdrawn: 0 });
    expect(result.latestApproved?.approvedBy).toBe('ali@colaberry.com');
    expect(result.openRequests).toHaveLength(2);
  });

  it('WITHHOLDS the builder name from a caller without the internship section', async () => {
    const result = await loadBuilderAgreements('agent-1', { maySeeBuilderName: false }, deps());
    expect(result.builderName).toBeNull();
    expect(result.builderNameVisibility).toBe('withheld');
    // The rest of the payload still arrives: the gate protects the name, not the agreements.
    expect(result.builderState).toBe('verified_active');
    expect(result.counts.approved).toBe(2);
    expect(result.openRequests).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain('Quincy');
  });

  it('shows the builder name to a caller who holds the section', async () => {
    const result = await loadBuilderAgreements('agent-1', { maySeeBuilderName: true }, deps());
    expect(result.builderName).toBe('Quincy Nkwain Ninying');
    expect(result.builderNameVisibility).toBe('shown');
  });

  it('reports not_linked for an agent no domain anchor points at', async () => {
    // Nine of the domain agents were in exactly this state for twelve days, so it is a real
    // state and not a failed read.
    const result = await loadBuilderAgreements('agent-x', { maySeeBuilderName: true },
      deps({ anchorsForAgent: async () => [] }));
    expect(result.linkState).toBe('not_linked');
    expect(result.domainKey).toBeNull();
    expect(result.counts).toEqual(emptyCounts());
    expect(result.openRequests).toEqual([]);
  });

  it('refuses to pick one when two anchors name the same agent', async () => {
    // The uniqueness constraint is on (tenant_id, domain_key), so a second tenant's anchor could
    // name this agent. Choosing the first would be guessing a tenant.
    const result = await loadBuilderAgreements('agent-1', { maySeeBuilderName: true },
      deps({ anchorsForAgent: async () => [anchor(), anchor({ domain_key: 'platform-other' })] }));
    expect(result.linkState).toBe('ambiguous');
    expect(result.domainKey).toBeNull();
    expect(result.builderNameVisibility).toBe('none');
  });

  it('handles a linked domain that has no change requests at all', async () => {
    // 8 of the 12 domains were in this state in production on 2026-12-03.
    const result = await loadBuilderAgreements('agent-2', { maySeeBuilderName: true }, deps({
      anchorsForAgent: async () => [anchor({ domain_key: 'curriculum', intended_builder: 'Ruth Kumera' })],
      countsByStatus: async () => [],
      latestApproved: async () => null,
      openRequests: async () => [],
    }));
    expect(result.linkState).toBe('linked');
    expect(result.counts).toEqual(emptyCounts());
    expect(result.latestApproved).toBeNull();
    expect(result.openRequests).toEqual([]);
  });

  it('handles an unassigned domain, which is where Reese actually is', async () => {
    const result = await loadBuilderAgreements('agent-3', { maySeeBuilderName: true }, deps({
      anchorsForAgent: async () => [anchor({
        domain_key: 'learner_success', intended_builder: null, intended_builder_state: 'unassigned',
      })],
    }));
    expect(result.builderNameVisibility).toBe('none');
    expect(result.builderName).toBeNull();
    expect(result.builderState).toBe('unassigned');
  });

  it('asks for open requests under a bounded limit', async () => {
    const seen: number[] = [];
    await loadBuilderAgreements('agent-1', { maySeeBuilderName: true },
      deps({ openRequests: async (_d, limit) => { seen.push(limit); return []; } }));
    expect(seen).toEqual([OPEN_REQUEST_LIMIT]);
  });

  it('lets a read failure surface rather than reporting an empty domain', async () => {
    // Returning zeros on a failed read would render as "nothing has been agreed", which is a
    // different claim from "this could not be loaded".
    await expect(loadBuilderAgreements('agent-1', { maySeeBuilderName: true },
      deps({ countsByStatus: async () => { throw new Error('connection terminated'); } })))
      .rejects.toThrow('connection terminated');
  });
});
