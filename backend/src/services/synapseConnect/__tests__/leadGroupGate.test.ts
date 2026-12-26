/**
 * SC2.5 (pre-deploy audit, Ali's decision 2026-12-25): with ENABLE_SYNAPSE_CONNECT off, Admin leads looks exactly as it
 * did before Synapse Connect. This file covers the Website-filter side: the `synapse_connect` lead group, the sales
 * default and saved preferences. Each case runs with the flag off and on; the flag is read per call.
 */
import { inspect } from 'util';
import Lead from '../../../models/Lead';
import { FLAGS } from '../../../config/featureFlags';
import { buildLeadWhere, getLeadSourceGroups } from '../../leadService';
import {
  LEAD_SOURCE_GROUPS, allKnownSources, defaultWebsiteKeysForRole, groupKeysForAudience, isGroupLive, liveLeadSourceGroups,
} from '../../leads/leadSourceGroups';
import { sanitizeWebsiteKeys } from '../../leads/leadViewPreferenceService';

const KEY = 'synapse_connect';
const original = FLAGS.synapseConnect;
afterEach(() => { FLAGS.synapseConnect = original; jest.restoreAllMocks(); });

describe('the synapse_connect lead group follows ENABLE_SYNAPSE_CONNECT', () => {
  it('off: not live, not in the sales default, not a valid saved key; every other group untouched', () => {
    FLAGS.synapseConnect = false;
    expect(isGroupLive(KEY)).toBe(false);
    expect(liveLeadSourceGroups().map((g) => g.key)).toEqual(LEAD_SOURCE_GROUPS.map((g) => g.key).filter((k) => k !== KEY));
    expect(groupKeysForAudience('enterprise')).not.toContain(KEY);
    expect(defaultWebsiteKeysForRole('sales')).not.toContain(KEY);
    expect(defaultWebsiteKeysForRole('sales')).toContain('colaberry_ai');
    expect(sanitizeWebsiteKeys([KEY, 'colaberry_ai'])).toEqual(['colaberry_ai']);
  });

  it('on: live, in the sales default and accepted as a saved key', () => {
    FLAGS.synapseConnect = true;
    expect(isGroupLive(KEY)).toBe(true);
    expect(liveLeadSourceGroups()).toEqual(LEAD_SOURCE_GROUPS);
    expect(defaultWebsiteKeysForRole('sales')).toContain(KEY);
    expect(sanitizeWebsiteKeys([KEY, 'colaberry_ai'])).toEqual([KEY, 'colaberry_ai']);
  });

  it('the flag is read on every call, not at import', () => {
    FLAGS.synapseConnect = true;
    expect(isGroupLive(KEY)).toBe(true);
    FLAGS.synapseConnect = false;
    expect(isGroupLive(KEY)).toBe(false);
  });

  it('a group with no flag is always live, and an unknown key is not gated', () => {
    FLAGS.synapseConnect = false;
    expect(isGroupLive('colaberry_ai')).toBe(true);
    expect(isGroupLive('not-a-group')).toBe(true);
  });

  it('the raw source stays known either way, so a leftover card lead is never counted under "Other"', () => {
    FLAGS.synapseConnect = false;
    expect(allKnownSources()).toContain('synapse_connect');
  });
});

describe('a typed-in ?website=synapse_connect (buildLeadWhere)', () => {
  const shape = (website: string): string => inspect(buildLeadWhere({ website } as never), { depth: null });

  it('off: filters exactly like an unknown key, and leaves other keys in a list working', () => {
    FLAGS.synapseConnect = false;
    expect(shape('synapse_connect')).toBe(shape('not-a-group'));
    expect(shape('synapse_connect')).not.toContain("'synapse_connect'");
    expect(shape('synapse_connect,colaberry_ai')).toBe(shape('colaberry_ai'));
  });

  it('on: filters to the card source', () => {
    FLAGS.synapseConnect = true;
    expect(shape('synapse_connect')).toContain("'synapse_connect'");
    expect(shape('synapse_connect')).not.toBe(shape('not-a-group'));
  });
});

describe('GET /api/admin/leads/source-groups data (getLeadSourceGroups)', () => {
  const counts = [{ source: 'synapse_connect', count: '3' }, { source: 'website', count: '2' }];

  it('off: no Synapse Connect checkbox, even with card leads left over, and no "Other" bucket for them', async () => {
    FLAGS.synapseConnect = false;
    jest.spyOn(Lead, 'findAll').mockResolvedValue(counts as never);
    const groups = await getLeadSourceGroups();
    expect(groups.map((g) => g.key)).not.toContain(KEY);
    expect(groups.map((g) => g.key)).not.toContain('other');
    expect(groups.find((g) => g.key === 'colaberry_ai')?.count).toBe(2);
  });

  it('on: the group is listed with its count', async () => {
    FLAGS.synapseConnect = true;
    jest.spyOn(Lead, 'findAll').mockResolvedValue(counts as never);
    const groups = await getLeadSourceGroups();
    expect(groups.find((g) => g.key === KEY)).toMatchObject({ label: 'Synapse Connect', kind: 'event', count: 3 });
  });
});
