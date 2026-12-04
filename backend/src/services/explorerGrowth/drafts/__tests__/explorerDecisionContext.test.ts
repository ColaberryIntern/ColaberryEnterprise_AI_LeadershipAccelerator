import {
  decisionIdFromComposedBy,
  loadExplorerDecisionContext,
} from '../explorerDecisionContext';

const mockFindByPk = jest.fn();
jest.mock('../../../../models/ExplorerJourneyDecision', () => ({
  __esModule: true,
  default: { findByPk: (...a: unknown[]) => mockFindByPk(...a) },
}));

const UUID = '391f4197-bf86-4a4d-881c-7bdbbd4c4805';

function row(over: Record<string, unknown> = {}) {
  return {
    id: UUID,
    decision_date: '2026-12-04',
    mode: 'shadow',
    primary_state: 'NOT_STARTED',
    overlays: ['DORMANT', 'EVENT_READY'],
    e_score: 5,
    i_score: 1,
    f_score: 0,
    selected_action: 'SEND_EMAIL',
    reason: 'state=NOT_STARTED | dormant (>14d) | consent: can_spam_opt_out',
    candidate_actions: [],
    suppressed_actions: [],
    selected_content_assets: [],
    ai_involved: false,
    ai_rationale: null,
    ruleset_version: 'v3',
    executed: false,
    ...over,
  };
}

beforeEach(() => jest.clearAllMocks());

describe('decisionIdFromComposedBy', () => {
  it('reads the id out of a well-formed composer key', () => {
    expect(decisionIdFromComposedBy(`explorer_growth:${UUID}`)).toBe(UUID);
  });

  // Boundary cases: each of these is a real shape that reaches this function, and each must
  // return null rather than a half-parsed id that would then miss in the database.
  it.each([
    ['another composer', `maya_email:${UUID}`],
    ['no id at all', 'explorer_growth:'],
    ['an id that is not a uuid', 'explorer_growth:12345'],
    ['an empty string', ''],
    ['a suffix after the uuid', `explorer_growth:${UUID}:extra`],
  ])('returns null for %s', (_label, input) => {
    expect(decisionIdFromComposedBy(input)).toBeNull();
  });

  it('tolerates surrounding whitespace rather than failing on it', () => {
    expect(decisionIdFromComposedBy(`  explorer_growth:${UUID}  `)).toBe(UUID);
  });
});

describe('loadExplorerDecisionContext', () => {
  it('maps a decision onto the shape the approval screen renders', async () => {
    mockFindByPk.mockResolvedValue(row({
      candidate_actions: [
        { action_type: 'SEND_EMAIL', campaign_key: 'explorer_activation_restart', priority_tier: 6, intra_tier_score: 70, rationale: ['state=NOT_STARTED', 'dormant (>14d)'] },
      ],
      suppressed_actions: [
        { action_type: 'SEND_EMAIL', campaign_key: 'explorer_weekly_digest', reason: 'lower priority than tier 6' },
      ],
      selected_content_assets: [
        { title: 'Welcome to Your AI Preview', asset_type: 'LESSON', url: '/portal/runtime/abc', source_id: 'abc' },
      ],
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);

    expect(out).not.toBeNull();
    expect(out!.primary_state).toBe('NOT_STARTED');
    expect(out!.overlays).toEqual(['DORMANT', 'EVENT_READY']);
    expect(out!.e_score).toBe(5);
    expect(out!.mode).toBe('shadow');
    expect(out!.candidates).toHaveLength(1);
    expect(out!.candidates[0].chosen).toBe(true);
    expect(out!.suppressed[0].campaign_key).toBe('explorer_weekly_digest');
    expect(out!.assets[0]).toEqual({ title: 'Welcome to Your AI Preview', asset_type: 'LESSON', url: '/portal/runtime/abc' });
  });

  it('carries no field the screen was not given, so a new column cannot leak into an admin response', async () => {
    mockFindByPk.mockResolvedValue(row({
      lead_id: 25256,
      enrollment_id: 'ee0f02b7-49f8-41ab-a30a-49e0229a7a83',
      selected_content_assets: [{ title: 'T', asset_type: 'LESSON', url: '/u', source_id: 'secret-source', source_system: 'timeline_cards' }],
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);
    const flat = JSON.stringify(out);

    expect(flat).not.toContain('25256');
    expect(flat).not.toContain('ee0f02b7');
    expect(flat).not.toContain('secret-source');
    expect(flat).not.toContain('timeline_cards');
  });

  it('marks exactly one candidate chosen when two share the selected action', async () => {
    // Two rows carry SEND_EMAIL. Marking both "chosen" would misreport what the Governor did,
    // so the higher-priority one keeps it: lower tier first, then higher intra-tier score.
    mockFindByPk.mockResolvedValue(row({
      candidate_actions: [
        { action_type: 'SEND_EMAIL', campaign_key: 'weekly_digest', priority_tier: 9, intra_tier_score: 30, rationale: [] },
        { action_type: 'SEND_EMAIL', campaign_key: 'activation_restart', priority_tier: 6, intra_tier_score: 70, rationale: [] },
      ],
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);

    expect(out!.candidates.filter((c) => c.chosen)).toHaveLength(1);
    expect(out!.candidates.find((c) => c.chosen)!.campaign_key).toBe('activation_restart');
  });

  it('breaks a tier tie on the higher intra-tier score', async () => {
    mockFindByPk.mockResolvedValue(row({
      candidate_actions: [
        { action_type: 'SEND_EMAIL', campaign_key: 'low', priority_tier: 6, intra_tier_score: 10, rationale: [] },
        { action_type: 'SEND_EMAIL', campaign_key: 'high', priority_tier: 6, intra_tier_score: 90, rationale: [] },
      ],
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);
    expect(out!.candidates.find((c) => c.chosen)!.campaign_key).toBe('high');
  });

  it('marks nothing chosen when no candidate matches the selected action', async () => {
    mockFindByPk.mockResolvedValue(row({
      selected_action: 'RECOMMEND_LESSON',
      candidate_actions: [{ action_type: 'SEND_EMAIL', campaign_key: 'x', priority_tier: 6, intra_tier_score: 70, rationale: [] }],
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);
    expect(out!.candidates.some((c) => c.chosen)).toBe(false);
  });

  it('returns null without touching the database when the composer is not Explorer Growth', async () => {
    expect(await loadExplorerDecisionContext(`maya_email:${UUID}`)).toBeNull();
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  it('returns null when the decision row has been pruned', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect(await loadExplorerDecisionContext(`explorer_growth:${UUID}`)).toBeNull();
  });

  it('survives a row whose json columns are null rather than arrays', async () => {
    // A legitimately empty decision must render as an empty panel, never throw and cost the
    // reviewer the whole screen.
    mockFindByPk.mockResolvedValue(row({
      overlays: null, candidate_actions: null, suppressed_actions: null,
      selected_content_assets: null, reason: null, e_score: null, ruleset_version: null,
    }));

    const out = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);

    expect(out!.overlays).toEqual([]);
    expect(out!.candidates).toEqual([]);
    expect(out!.suppressed).toEqual([]);
    expect(out!.assets).toEqual([]);
    expect(out!.reason).toBe('');
    expect(out!.e_score).toBeNull();
  });

  it('reads the same row the same way twice', async () => {
    mockFindByPk.mockResolvedValue(row());
    const a = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);
    const b = await loadExplorerDecisionContext(`explorer_growth:${UUID}`);
    expect(a).toEqual(b);
  });
});
