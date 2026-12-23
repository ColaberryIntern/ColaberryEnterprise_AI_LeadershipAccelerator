import { voiceStudioChildRoutes } from '../voiceStudioRoutes';
import { adminRouteSource } from '../../../../routes/__tests__/testEnv/routeSources';

describe('Voice Studio child routes', () => {
  it('has one route per console tab, Overview as the index, keys unique', () => {
    const routes = voiceStudioChildRoutes();
    const paths = routes.map((r) => (r.props as { index?: boolean; path?: string }).index ? '(index)' : (r.props as { path: string }).path);
    expect(paths).toEqual(['(index)', 'agents', 'knowledge', 'lab', 'numbers', 'calls', 'trust', 'quality', 'costs']);
    expect(new Set(routes.map((r) => r.key)).size).toBe(routes.length);
  });

  it('the real admin route table mounts them under the literal /admin/voice-studio parent', () => {
    // AN2.2 moved the route into routes/hubRoutes/grow.tsx (inside the Communications hub frame); read every admin
    // route module. The parent path, the layout and the child routes must still be exactly these.
    const src = adminRouteSource();
    expect(src).toMatch(/<Route (?:key="[^"]*" )?path="\/admin\/voice-studio" element=\{<VoiceStudioLayout \/>\}>\{voiceStudioChildRoutes\(\)\}<\/Route>/);
  });
});
