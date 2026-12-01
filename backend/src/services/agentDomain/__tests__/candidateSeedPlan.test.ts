/**
 * The L0-CHOOSE candidate plan.
 *
 * The table was empty for every domain and the rung asks a builder to pick one of four, so every
 * builder stopped there. What this file guards is not "did we write four rows" but the two claims
 * that make the four defensible: they are REAL capabilities of that domain rather than invented
 * options, and they EXCLUDE the one already in flight.
 */
import {
  CANDIDATES_PER_DOMAIN,
  FIRST_OFFERED_INDEX,
  liveCapabilityTitle,
  planAllCandidates,
  planCandidatesForDomain,
} from '../candidateSeedPlan';
import { loadAllMatrices } from '../capabilityRecord';
import { AGENT_DOMAIN_KEYS } from '../agentDomainRegistry';
import { CANDIDATE_INSERT_SQL } from '../../../scripts/seedAgentDomainCandidates';

describe('the shape of the offer', () => {
  it('POSITIVE CONTROL: there are matrices to plan from', () => {
    // Without this, every assertion below could pass over an empty set.
    expect(loadAllMatrices().size).toBe(12);
    expect(planAllCandidates().length).toBeGreaterThan(40);
  });

  it('offers four per domain, and 48 across the twelve', () => {
    expect(CANDIDATES_PER_DOMAIN).toBe(4);
    for (const key of AGENT_DOMAIN_KEYS) {
      expect(planCandidatesForDomain(key)).toHaveLength(4);
    }
    expect(planAllCandidates()).toHaveLength(48);
  });

  /**
   * THE ASSERTION THIS FILE EXISTS FOR. The first capability in a matrix is the one already in
   * flight — `liveCapabilityIds` defaults to exactly it, and its seven rungs are the ones on the
   * board. Offering a builder the task they are already doing is the obvious way to get this
   * wrong, so the exclusion is pinned rather than left to `slice`.
   */
  it('never offers the capability already in flight', () => {
    expect(FIRST_OFFERED_INDEX).toBe(1);
    for (const key of AGENT_DOMAIN_KEYS) {
      const live = liveCapabilityTitle(key);
      expect(live).toBeTruthy();
      expect(planCandidatesForDomain(key).map((c) => c.title)).not.toContain(live);
    }
  });

  it('every candidate is a REAL capability of its own domain, not an invented option', () => {
    for (const key of AGENT_DOMAIN_KEYS) {
      const real = new Set(loadAllMatrices().get(key)!.capabilities.map((c) => c.name));
      for (const cand of planCandidatesForDomain(key)) {
        expect(real.has(cand.title)).toBe(true);
        expect(cand.domain_key).toBe(key);
      }
    }
  });

  it('titles are unique within a domain, because the unique index is on (domain_key, title)', () => {
    for (const key of AGENT_DOMAIN_KEYS) {
      const titles = planCandidatesForDomain(key).map((c) => c.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
  });

  it('claims only what it knows: research source, unchecked product state', () => {
    for (const c of planAllCandidates()) {
      // 'unchecked' is not laziness. Whether the product can already do it is the builder's NEXT
      // rung, and the schema forbids a matched_feature_key while unchecked.
      expect(c.product_state).toBe('unchecked');
      expect(c.source).toBe('research');
      // The note has to let a builder trace the candidate back to its record.
      expect(c.source_note).toContain(`${c.domain_key}.`);
      expect(c.source_note).toMatch(/built: (absent|partial|implemented|unknown)/);
    }
  });

  it('refuses a domain that has no matrix rather than returning nothing', () => {
    // Returning [] for an unknown key would seed nothing and report success.
    expect(() => planCandidatesForDomain('not_a_domain')).toThrow(/No capability matrix/);
  });
});

describe('the write', () => {
  it('is idempotent on the real unique index, not on a generated id', () => {
    // The id column defaults to gen_random_uuid(), so there is nothing stable to conflict on
    // except (domain_key, title). If this ON CONFLICT target were ever changed to `id`, a re-run
    // would insert a second copy of every candidate and nothing would notice.
    expect(CANDIDATE_INSERT_SQL).toMatch(/ON CONFLICT \(domain_key, title\) DO NOTHING/);
  });

  it('gives every column its own bind placeholder', () => {
    // A statement sharing a placeholder between a varchar and a text column is refused at parse,
    // and pinning the type elsewhere can make it resolve and write the wrong column silently.
    const cols = CANDIDATE_INSERT_SQL.match(/\(domain_key, title, source, source_note, product_state\)/);
    expect(cols).not.toBeNull();
    expect(CANDIDATE_INSERT_SQL).toContain('($1, $2, $3, $4, $5)');
    expect(CANDIDATE_INSERT_SQL).not.toMatch(/\$1[^0-9][\s\S]*\$1[^0-9]/);
  });

  it('writes no column the schema forbids while unchecked', () => {
    // matched_feature_key must be NULL while product_state is 'unchecked'
    // (chk_adcand_match_is_checked). The insert must not name it at all.
    expect(CANDIDATE_INSERT_SQL).not.toContain('matched_feature_key');
    expect(CANDIDATE_INSERT_SQL).not.toContain('proven_by_hand_at');
    expect(CANDIDATE_INSERT_SQL).not.toContain('screen_request_id');
    expect(CANDIDATE_INSERT_SQL).not.toContain('tool_request_id');
  });
});
