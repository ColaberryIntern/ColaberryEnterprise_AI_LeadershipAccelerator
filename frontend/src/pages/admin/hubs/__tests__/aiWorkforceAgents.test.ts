import { visibleHubs, HUBS, type Viewer } from '../../../../adminOs/hubs';
import identitiesFile from '../../../../adminOs/__fixtures__/accessIdentities.json';
import { activeHubOf } from '../../../../components/Layout/sidebar/sidebarModel';
import { hubFrame } from '../hubFrame';

/**
 * AN2.4: the live agent list lives under AI Workforce, end to end. Built on the real hub registry and the frozen
 * login fixture (adminOs/__fixtures__/accessIdentities.json), not on test-made viewers:
 *  - a login that holds `agents` and not `internship` sees AI Workforce > Agents and no Interns entry;
 *  - a login that holds `internship` and not `agents` still sees Interns, and no Agents tab;
 *  - both agent detail pages (/admin/agents/:id and /admin/internship/agent/:domainKey) highlight AI Workforce in
 *    the sidebar and open in its frame with Agents lit, although the second sits under the /admin/internship prefix.
 * The routes themselves are pinned to the frame by routes/__tests__/adminRouteTable.test.tsx (WIRED).
 */

interface Identity { id: string; sections: string[]; isFullAdmin: boolean; hasPortalAccount: boolean }
const identities = (identitiesFile as { identities: Identity[] }).identities;
const viewer = (id: string): Viewer => {
  const i = identities.find((x) => x.id === id);
  if (!i) throw new Error(`no fixture identity ${id}`);
  return { canSection: (s) => i.sections.includes(s), isFullAdmin: i.isFullAdmin, hasPortalAccount: i.hasPortalAccount };
};
const hubKeys = (who: Viewer) => visibleHubs(who).map((h) => h.key);
const tabKeys = (who: Viewer, hub: string) => visibleHubs(who).find((h) => h.key === hub)?.tabs.map((t) => t.key) ?? [];
const aiWorkforce = HUBS.find((h) => h.key === 'ai-workforce')!;

const AGENT_PAGES = ['/admin/agents/curriculum-agent', '/admin/internship/agent/curriculum'];

describe('AI Workforce owns the live agent list', () => {
  it('an agents-only login sees AI Workforce > Agents and no Interns entry', () => {
    const who = viewer('mgmt:communications+agents');
    expect(hubKeys(who)).toContain('ai-workforce');
    expect(tabKeys(who, 'ai-workforce')).toContain('agents');
    expect(hubKeys(who)).not.toContain('interns');
  });

  it('an internship login still sees Interns, and no Agents tab', () => {
    const who = viewer('mgmt:internship_review');
    expect(hubKeys(who)).toContain('interns');
    expect(tabKeys(who, 'ai-workforce')).not.toContain('agents');
  });

  it('a login with both sees both', () => {
    const who = viewer('mgmt:internship_review+agents');
    expect(hubKeys(who)).toEqual(expect.arrayContaining(['interns', 'ai-workforce']));
    expect(tabKeys(who, 'ai-workforce')).toContain('agents');
  });

  it.each(AGENT_PAGES)('%s highlights AI Workforce > Agents in the sidebar', (path) => {
    expect(activeHubOf(path)).toEqual({ hub: 'ai-workforce', tab: 'agents', group: 'team' });
  });

  it.each(AGENT_PAGES)('%s opens in the AI Workforce frame with Agents lit for an agents holder', (path) => {
    const frame = hubFrame(aiWorkforce, path, viewer('mgmt:communications+agents'));
    expect(frame.activeKey).toBe('agents');
    expect(frame.liveTab).toEqual({ key: 'agents', label: 'Agents', at: 0 });
  });

  it('the Interns page itself and its other detail pages stay with Interns', () => {
    for (const path of ['/admin/internship', '/admin/internship/artifact/a1', '/admin/internship/video/v1']) {
      expect(activeHubOf(path)?.hub).toBe('interns');
    }
  });

  it('an agent page path that is not a single segment is not claimed by the live pattern', () => {
    expect(activeHubOf('/admin/agents/a/b')?.tab).not.toBe('agents');
  });
});
