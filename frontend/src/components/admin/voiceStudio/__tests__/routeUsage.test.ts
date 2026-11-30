import { publishedOptions, publishMessage, retireMessage, routesForAgent, routeTarget } from '../routeUsage';
import type { AgentCard, RouteRow } from '../../../../services/voiceStudioApi';

const card = (name: string, active: { id: string; version: number; engine: string } | null): AgentCard => ({
  profile: { id: `p-${name}`, name, brand_slug: 'colaberry', agent_key: name, direction: 'outbound', status: 'active', active_version_id: active?.id ?? null, updated_at: '' },
  versions: { total: 2, drafts: 0, approved: 0 },
  active: active ? { ...active, language: 'en-US', content_hash: 'h', approved_by: 'x', approved_at: null } : null,
});
const route = (path: string, version: string | null, mode = 'canary'): RouteRow => ({
  id: `r-${path}`, path_key: path, call_type: path, brand_slug: 'colaberry', engine: 'conversation_relay', mode, canary_percent: 5, version_id: version, fallback: { kind: 'legacy' }, approved_by: null, approved_at: null, calls_7d: 0,
});
const AGENTS = [card('Zed', { id: 'vz', version: 2, engine: 'openai_realtime' }), card('Cory', { id: 'vc3', version: 3, engine: 'conversation_relay' }), card('Draft only', null)];

describe('routeUsage (AB2.1)', () => {
  it('offers only published versions, one per agent, labelled by name, number and engine', () => {
    expect(publishedOptions(AGENTS)).toEqual([
      { id: 'vc3', label: 'Cory v3, Engine A (Conversation Relay)' },
      { id: 'vz', label: 'Zed v2, Engine B (OpenAI Realtime)' },
    ]); // the agent with only drafts offers nothing
  });

  it('a route naming a version that is not published is called out (it falls back)', () => {
    expect(routeTarget(null, AGENTS)).toEqual({ kind: 'none' });
    expect(routeTarget('vc3', AGENTS)).toMatchObject({ kind: 'published', label: expect.stringContaining('Cory v3') });
    expect(routeTarget('vc2-old-version-id', AGENTS)).toEqual({ kind: 'not_published', label: 'version vc2-old-' });
    expect(routeTarget('vc3', null)).toEqual({ kind: 'unknown', label: 'version vc3' }); // agents not loaded: claim nothing
  });

  it('routesForAgent finds routes naming ANY of the agent versions', () => {
    const routes = [route('a', 'vc2'), route('b', 'vc3'), route('c', 'vz'), route('d', null)];
    expect(routesForAgent(routes, [{ id: 'vc2' }, { id: 'vc3' }]).map((r) => r.path_key)).toEqual(['a', 'b']);
  });

  it('publish: nothing moves ONTO the new version; calls on routes of the retired previous version go to their fallback', () => {
    expect(publishMessage(3, 'vc3', null, [])).toBe('Version 3 published. No calls move onto it until a route names it. Use "Use on route" to choose one.');
    // The one case the verifier named: a route that was carrying calls on the previous version.
    const one = publishMessage(3, 'vc3', 'vc2', [route('interest', 'vc2', 'canary'), route('b', 'vc3')]);
    expect(one).toBe('Version 3 published. No calls move onto it until a route names it. The previous version was retired, so calls on interest (canary) now go to Synthflow (legacy) until you point it at version 3.');
    expect(one).not.toMatch(/does not move any calls/i);
    expect(publishMessage(3, 'vc3', 'vc2', [route('x', 'vc2'), route('y', 'vc2', 'live')])).toContain('calls on x (canary), y (live) now go to Synthflow (legacy) until you point them at version 3.');
    // Only routes that were CARRYING calls on the PREVIOUS published version: not shadow/legacy, not an old draft.
    expect(publishMessage(3, 'vc3', 'vc2', [route('s', 'vc2', 'shadow'), route('l', 'vc2', 'legacy'), route('d', 'vc1-draft', 'canary')])).not.toContain('Synthflow');
    expect(publishMessage(3, 'vc3', null, [route('d', 'vc1-draft', 'canary')])).not.toContain('Synthflow'); // nothing was published before
    expect(publishMessage(3, 'vc3', 'vc2', null)).toContain('Routes could not be checked');
    for (const m of [publishMessage(3, 'vc3', null, []), publishMessage(3, 'vc3', 'vc2', null)]) expect(m).not.toMatch(/new calls use it/i);
  });

  it('retire: calls on routes that were using it go to their fallback; singular and plural read right', () => {
    expect(retireMessage(2, 'vc2', [route('interest', 'vc2'), route('b', 'vc3')])).toBe('Version 2 retired. Calls on interest (canary) now go to Synthflow (legacy) until it is pointed at a published version.');
    expect(retireMessage(2, 'vc2', [route('a', 'vc2', 'live'), route('b', 'vc2', 'test')])).toBe('Version 2 retired. Calls on a (live), b (test) now go to Synthflow (legacy) until they are pointed at a published version.');
    expect(retireMessage(2, 'vc2', [route('b', 'vc3'), route('s', 'vc2', 'shadow')])).toBe('Version 2 retired. No route was sending calls to it.');
    expect(retireMessage(2, 'vc2', null)).toContain('could not be checked');
  });
});
