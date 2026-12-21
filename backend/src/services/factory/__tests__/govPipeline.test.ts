import { assignedOpportunityUuids, deriveGovPipelineStage, projectGovPipelineCard, resolveGovCloseDate, resolveGovCloseDateWithVetting, splitBuildersByRoster, staffBuilderName } from '../govPipeline';

describe('assignedOpportunityUuids', () => {
  const card = (key: string, deliveryProjectId: string | null, hasActiveIntern: boolean) => ({ key, deliveryProjectId, hasActiveIntern });

  it('returns the discovery uuid of a pursuit with a project and an active intern', () => {
    expect([...assignedOpportunityUuids([card('gws:abc', 'dp1', true)])]).toEqual(['abc']);
  });
  it('skips a project with no active intern (the nav skips it too)', () => {
    expect(assignedOpportunityUuids([card('gws:abc', 'dp1', false)]).size).toBe(0);
  });
  it('skips a pursuit with no delivery project', () => {
    expect(assignedOpportunityUuids([card('gws:abc', null, true)]).size).toBe(0);
  });
  it('skips an op:gov: canonical id, which cannot map to a discovery uuid', () => {
    expect(assignedOpportunityUuids([card('op:gov:abc', 'dp1', true)]).size).toBe(0);
  });
  it('is empty for no cards', () => {
    expect(assignedOpportunityUuids([]).size).toBe(0);
  });
});

describe('deriveGovPipelineStage', () => {
  it('no_bid → passed', () => expect(deriveGovPipelineStage('no_bid', false)).toBe('passed'));
  it('no_bid stays passed even with a stale project (materialized ignored)', () => expect(deriveGovPipelineStage('no_bid', true)).toBe('passed'));
  it('pending_review → qualifying', () => expect(deriveGovPipelineStage('pending_review', false)).toBe('qualifying'));
  it('needs_evidence → qualifying', () => expect(deriveGovPipelineStage('needs_evidence', false)).toBe('qualifying'));
  it('approved_bid_pursuit + not materialized → ready_to_assign', () => expect(deriveGovPipelineStage('approved_bid_pursuit', false)).toBe('ready_to_assign'));
  it('approved_bid_pursuit + materialized → in_build', () => expect(deriveGovPipelineStage('approved_bid_pursuit', true)).toBe('in_build'));
  it('rfi_response + materialized → in_build', () => expect(deriveGovPipelineStage('rfi_response', true)).toBe('in_build'));
  it('rfi_response + not materialized → ready_to_assign', () => expect(deriveGovPipelineStage('rfi_response', false)).toBe('ready_to_assign'));
  it('an unknown decision degrades to the qualifying lane', () => expect(deriveGovPipelineStage('something_new', false)).toBe('qualifying'));
});

describe('projectGovPipelineCard', () => {
  // applicability 'always' + submission + binding + evidenceRef present → not blocking → canApprovePursuit true.
  const establishedReq = {
    id: 'R1', applicability: 'always', dueStage: 'submission',
    bindingStatus: 'binding_solicitation_requirement', evidenceRef: { docId: 'd1' },
  };

  it('projects a decoupled (gws) Round-2 pursuit from provenance + established + ZIP attestation', () => {
    const rec = {
      canonical_opportunity_id: 'gws:11111111-1111-1111-1111-111111111111',
      bidding_entity: 'colaberry', decision: 'needs_evidence', version: 3,
      delivery_project_id: null,
      requirements_json: {
        provenance: { title: 'Work Order Management', agency: 'City of Example' },
        established: [establishedReq],
        reviewedDocuments: [{ method: 'solicitation_zip', sha256: 'abc123' }],
        pursuitKind: 'software',
      },
      updated_at: '2026-10-27T00:00:00.000Z', created_at: '2026-10-20T00:00:00.000Z',
    };
    const card = projectGovPipelineCard(rec, null);
    expect(card.stage).toBe('qualifying');
    expect(card.isDecoupled).toBe(true);
    expect(card.title).toBe('Work Order Management');
    expect(card.agency).toBe('City of Example');
    expect(card.establishedCount).toBe(1);
    expect(card.zipAttested).toBe(true);
    expect(card.readyToAdvance).toBe(true);
    expect(card.pursuitKind).toBe('software');
    expect(card.build).toBeNull();
    expect(card.updatedAt).toBe('2026-10-27T00:00:00.000Z');
  });

  it('readyToAdvance is false and zipAttested false when nothing is established yet', () => {
    const rec = {
      canonical_opportunity_id: 'gws:22222222-2222-2222-2222-222222222222',
      bidding_entity: 'colaberry', decision: 'pending_review', version: 1,
      requirements_json: { established: [] },
    };
    const card = projectGovPipelineCard(rec, null);
    expect(card.stage).toBe('qualifying');
    expect(card.establishedCount).toBe(0);
    expect(card.readyToAdvance).toBe(false);
    expect(card.zipAttested).toBe(false);
    expect(card.title).toBeNull();
    expect(card.createdAt).toBeNull();
  });

  it('projects a canonical approved + materialized pursuit from source_snapshot as in_build with progress', () => {
    const rec = {
      canonical_opportunity_id: `op:gov:${'a'.repeat(32)}`,
      bidding_entity: 'colaberry', decision: 'approved_bid_pursuit', version: 5,
      delivery_project_id: 'dp-1',
      source_snapshot: { title: 'ERP Modernization', agency: 'State of Example' },
      requirements_json: { established: [establishedReq] },
      updated_at: '2026-10-27T12:00:00.000Z',
    };
    const build = { studentProjectId: 'sp-1', pct: 40, verified: 2, total: 5, studentProjectName: 'ERP build' };
    const card = projectGovPipelineCard(rec, build);
    expect(card.stage).toBe('in_build');
    expect(card.isDecoupled).toBe(false);
    expect(card.title).toBe('ERP Modernization');
    expect(card.agency).toBe('State of Example');
    expect(card.deliveryProjectId).toBe('dp-1');
    expect(card.build?.pct).toBe(40);
    expect(card.build?.total).toBe(5);
  });

  it('an approved pursuit with no materialized build is ready_to_assign', () => {
    const rec = {
      canonical_opportunity_id: 'gws:33333333-3333-3333-3333-333333333333',
      bidding_entity: 'colaberry', decision: 'approved_bid_pursuit', version: 4,
      delivery_project_id: 'dp-2', requirements_json: { established: [establishedReq] },
    };
    expect(projectGovPipelineCard(rec, null).stage).toBe('ready_to_assign');
  });

  it('a no_bid pursuit projects to the passed-on drawer', () => {
    const rec = {
      canonical_opportunity_id: 'gws:44444444-4444-4444-4444-444444444444',
      bidding_entity: 'colaberry', decision: 'no_bid', version: 2, requirements_json: {},
    };
    expect(projectGovPipelineCard(rec, null).stage).toBe('passed');
  });

  it('surfaces the passed assigned interns, hasActiveIntern, and the resolved close date', () => {
    const rec = {
      canonical_opportunity_id: 'gws:55555555-5555-5555-5555-555555555555',
      bidding_entity: 'colaberry', decision: 'approved_bid_pursuit', version: 1,
      delivery_project_id: 'dp-9', source_snapshot: { closeDate: '2026-12-01' },
      requirements_json: { established: [] },
    };
    const card = projectGovPipelineCard(rec, { studentProjectId: 'sp', pct: 0, verified: 0, total: 3, studentProjectName: null },
      [{ identityId: 'id-1', name: 'Omolola', email: 'om@x.com' }]);
    expect(card.closeDate).toBe('2026-12-01');
    expect(card.assignedInterns).toEqual([{ identityId: 'id-1', name: 'Omolola', email: 'om@x.com' }]);
    expect(card.hasActiveIntern).toBe(true);
  });

  it('defaults to no assigned interns (hasActiveIntern false) when none are passed', () => {
    const card = projectGovPipelineCard({ canonical_opportunity_id: 'gws:x', requirements_json: {} }, null);
    expect(card.assignedInterns).toEqual([]);
    expect(card.hasActiveIntern).toBe(false);
  });

  // A ZIP-uploaded pursuit can reach approval carrying only its workspace uuid: no provenance title, no OP
  // snapshot. Before the fallback below, the funnel card title was null and the left-nav label degraded to the
  // raw `gws:<uuid>` key, which is what made the Crash Records build unfindable on the admin page.
  const untitled = (deliveryProjectId: string | null = 'dp-crash') => ({
    canonical_opportunity_id: 'gws:2ac2fdbc-9675-4f61-9baa-1020493600e8',
    bidding_entity: 'colaberry', decision: 'approved_bid_pursuit', version: 1,
    delivery_project_id: deliveryProjectId,
    requirements_json: { provenance: { uuid: '2ac2fdbc-9675-4f61-9baa-1020493600e8' } },
  });

  it('falls back to the materialized project name when the pursuit itself never captured a title', () => {
    const card = projectGovPipelineCard(untitled(), {
      studentProjectId: 'sp-crash', pct: 0, verified: 0, total: 16,
      studentProjectName: 'Crash Records Information System Service Agreement',
    });
    expect(card.title).toBe('Crash Records Information System Service Agreement');
  });

  it('prefers the pursuit\'s own title over the project name when it has one', () => {
    const rec = { ...untitled(), requirements_json: { provenance: { title: 'The real solicitation title' } } };
    const card = projectGovPipelineCard(rec, {
      studentProjectId: 'sp', pct: 0, verified: 0, total: 1, studentProjectName: 'Whatever the operator typed',
    });
    expect(card.title).toBe('The real solicitation title');
  });

  it('stays null for an untitled pursuit with no build to borrow a name from', () => {
    expect(projectGovPipelineCard(untitled(null), null).title).toBeNull();
  });

  it('treats an empty project name as no name rather than an empty title', () => {
    const card = projectGovPipelineCard(untitled(), {
      studentProjectId: 'sp', pct: 0, verified: 0, total: 1, studentProjectName: null,
    });
    expect(card.title).toBeNull();
  });
});

describe('resolveGovCloseDate', () => {
  it('prefers the OP snapshot closeAt verbatim, keeping the time', () => {
    expect(resolveGovCloseDate({ source_snapshot: { closeAt: '2026-11-06T17:00:00Z' } })).toBe('2026-11-06T17:00:00Z');
  });
  it('falls back to the snapshot closeDate (date-only)', () => {
    expect(resolveGovCloseDate({ source_snapshot: { closeDate: '2026-11-06' } })).toBe('2026-11-06');
  });
  it('picks the submission line from the dossier key-dates for a ZIP pursuit, skipping questions', () => {
    const rec = { requirements_json: { dossier: { keyDates: [
      { date: 'Oct. 20th, 2026', text: 'Questions due' },
      { date: 'Nov. 6th, 2026', text: 'Proposals must be received by' },
    ] } } };
    expect(resolveGovCloseDate(rec)).toBe('2026-11-06');
  });
  it('is null when nothing resolves — the client treats unknown as not-expired, not hidden', () => {
    expect(resolveGovCloseDate({ requirements_json: {} })).toBeNull();
    expect(resolveGovCloseDate({})).toBeNull();
  });
  it('a management-set manualDeadline WINS everywhere — the date flows to list cards + the nav badge', () => {
    // no snapshot at all -> the manual override is the resolved close date
    expect(resolveGovCloseDate({ requirements_json: { manualDeadline: { closeDate: '2026-12-15' } } })).toBe('2026-12-15');
    // and it beats a snapshot closeAt (management corrected the pursuit's date)
    expect(resolveGovCloseDate({ requirements_json: { manualDeadline: { closeDate: '2026-12-15' } }, source_snapshot: { closeAt: '2026-11-06T17:00:00Z' } })).toBe('2026-12-15');
  });
  it('ignores a boilerplate "effective on or after" policy line — the Harris County Precinct 4 nav-miss', () => {
    // The ONLY dossier key date on the Harris County Constable Precinct 4 pursuit is a general-requirements policy
    // line. It contains "proposals" and "due", so the old resolver read it as a 2009 close date and the nav hid the
    // assigned build as expired. It must now resolve to null (unknown -> the nav keeps the assigned build visible).
    const harris = { requirements_json: { dossier: { keyDates: [
      { date: 'November 1, 2009', text: 'This policy is effective for all bids/proposals due on or after November 1, 2009.' },
    ] } } };
    expect(resolveGovCloseDate(harris)).toBeNull();
  });
  it('still picks the real submission line when boilerplate sits alongside it', () => {
    const rec = { requirements_json: { dossier: { keyDates: [
      { date: 'November 1, 2009', text: 'This policy is effective for all bids/proposals due on or after November 1, 2009.' },
      { date: 'Dec. 15th, 2026', text: 'Proposals must be received by' },
    ] } } };
    expect(resolveGovCloseDate(rec)).toBe('2026-12-15');
  });
});

describe('resolveGovCloseDateWithVetting — the feed close date on the vetting record is the fallback', () => {
  it('falls back to the vetting opportunity close date when the pursuit record carries none (ZIP-uploaded case)', () => {
    const rec = { requirements_json: { dossier: {} }, source_snapshot: null }; // no own close date
    expect(resolveGovCloseDate(rec)).toBeNull();
    expect(resolveGovCloseDateWithVetting(rec, { closeDate: '2026-11-25', priorityScore: 74 })).toBe('2026-11-25');
  });

  it('keeps the pursuit record own close date when it has one (the vetting is only a fallback)', () => {
    const rec = { source_snapshot: { closeDate: '2026-12-01' }, requirements_json: {} };
    expect(resolveGovCloseDateWithVetting(rec, { closeDate: '2026-11-25' })).toBe('2026-12-01');
  });

  it('is null when neither the record nor the vetting carries a close date', () => {
    expect(resolveGovCloseDateWithVetting({ requirements_json: {} }, null)).toBeNull();
    expect(resolveGovCloseDateWithVetting({ requirements_json: {} }, { closeDate: null })).toBeNull();
  });

  it('projectGovPipelineCard uses the vetting fallback for the left-nav days-left badge', () => {
    const rec = { canonical_opportunity_id: 'gws:2ac2fdbc', requirements_json: { dossier: {} }, source_snapshot: null, delivery_project_id: 'dp1' };
    expect(projectGovPipelineCard(rec, null).closeDate).toBeNull();                                   // without the vetting, no date
    expect(projectGovPipelineCard(rec, null, [], { closeDate: '2026-11-25' }).closeDate).toBe('2026-11-25'); // with it, the deadline resolves
  });
});

describe('splitBuildersByRoster', () => {
  const roster = new Map([['i1', { name: 'Omolola', email: 'om@x.com' }]]);

  it('puts roster builders in interns (named from the roster) and everyone else in staff', () => {
    const out = splitBuildersByRoster([{ identityId: 'i1', email: null }, { identityId: 's1', email: 'ali@x.com' }], roster);
    expect(out.interns).toEqual([{ identityId: 'i1', name: 'Omolola', email: 'om@x.com' }]);
    expect(out.staff).toEqual([{ identityId: 's1', email: 'ali@x.com' }]);
  });

  it('returns two empty lists for a project with no builders', () => {
    expect(splitBuildersByRoster([], roster)).toEqual({ interns: [], staff: [] });
  });

  it('treats every builder as staff when the roster is empty, so the contract stays visible', () => {
    const out = splitBuildersByRoster([{ identityId: 'i1', email: null }], new Map());
    expect(out.interns).toEqual([]);
    expect(out.staff).toEqual([{ identityId: 'i1', email: null }]);
  });

  it('is deterministic: the same input gives the same split', () => {
    const b = [{ identityId: 'i1', email: null }, { identityId: 's1', email: null }];
    expect(splitBuildersByRoster(b, roster)).toEqual(splitBuildersByRoster(b, roster));
  });
});

describe('staffBuilderName', () => {
  it('prefers the display name, then the email local part, then "Staff"', () => {
    expect(staffBuilderName('Ali Muwwakkil', 'a@x.com')).toBe('Ali Muwwakkil');
    expect(staffBuilderName('  ', 'ali@x.com')).toBe('ali');
    expect(staffBuilderName(null, null)).toBe('Staff');
  });
});

describe('projectGovPipelineCard staffBuilders', () => {
  it('carries staff builders without counting them as an active intern', () => {
    const staff = [{ identityId: 's1', name: 'Ali', email: null }];
    const card = projectGovPipelineCard({ canonical_opportunity_id: 'gws:x', decision: 'approved_bid_pursuit', delivery_project_id: 'dp' }, null, [], null, staff);
    expect(card.staffBuilders).toEqual(staff);
    expect(card.hasActiveIntern).toBe(false);
  });

  it('defaults staffBuilders to an empty list', () => {
    expect(projectGovPipelineCard({ canonical_opportunity_id: 'gws:x' }, null).staffBuilders).toEqual([]);
  });
});
