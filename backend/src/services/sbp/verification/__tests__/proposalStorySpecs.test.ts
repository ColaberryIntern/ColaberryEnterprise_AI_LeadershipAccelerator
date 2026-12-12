/**
 * proposalSpecsFromRows: which P rows become judged specs, and with what criteria. Pure, no I/O.
 */
import {
  proposalSpecsFromRows,
  REPO_VERIFIABLE_PROPOSAL_STORY_IDS,
  HUMAN_ONLY_PROPOSAL_STORY_ID,
} from '../proposalStorySpecs';
import { PROPOSAL_STORY_IDS } from '../../proposalReadinessStories';

const row = (story_id: string, acceptance: unknown = [`${story_id} criterion`]) => ({ story_id, acceptance });

describe('proposalSpecsFromRows', () => {
  it('judges P1-P7 and never P8', () => {
    expect(REPO_VERIFIABLE_PROPOSAL_STORY_IDS).toEqual(PROPOSAL_STORY_IDS.slice(0, 7));
    expect(REPO_VERIFIABLE_PROPOSAL_STORY_IDS).not.toContain(HUMAN_ONLY_PROPOSAL_STORY_ID);

    const specs = proposalSpecsFromRows(PROPOSAL_STORY_IDS.map((id) => row(id)));
    expect(specs.map((s) => s.id)).toEqual([...PROPOSAL_STORY_IDS.slice(0, 7)]);
  });

  it('returns ladder order whatever order the rows arrive in', () => {
    const specs = proposalSpecsFromRows([row('STORY-P3'), row('STORY-P1'), row('STORY-P2')]);
    expect(specs.map((s) => s.id)).toEqual(['STORY-P1', 'STORY-P2', 'STORY-P3']);
  });

  it('judges the row\'s own criteria, as the checklist shows them', () => {
    const [spec] = proposalSpecsFromRows([row('STORY-P1', ['Given A, Then B', 'Trust: C'])]);
    expect(spec).toEqual({ id: 'STORY-P1', acceptance: ['Given A, Then B', 'Trust: C'] });
  });

  it('a non-gov board (no P rows) judges nothing', () => {
    expect(proposalSpecsFromRows([])).toEqual([]);
    expect(proposalSpecsFromRows([row('STORY-001'), row('STORY-000')])).toEqual([]);
  });

  it('skips a row with no usable criteria rather than judging it against nothing', () => {
    expect(proposalSpecsFromRows([row('STORY-P1', null), row('STORY-P2', []), row('STORY-P3', ['  '])])).toEqual([]);
  });

  it('never duplicates a story the plan already judges', () => {
    const specs = proposalSpecsFromRows([row('STORY-P1'), row('STORY-P2')], ['STORY-000', 'STORY-P1']);
    expect(specs.map((s) => s.id)).toEqual(['STORY-P2']);
  });

  it('is idempotent: the same rows give the same specs', () => {
    const rows = [row('STORY-P2'), row('STORY-P1')];
    expect(proposalSpecsFromRows(rows)).toEqual(proposalSpecsFromRows(rows));
  });
});
