import fs from 'fs';
import path from 'path';
import { voiceStudioChildRoutes } from '../voiceStudioRoutes';

describe('Voice Studio child routes', () => {
  it('has one route per console tab, Overview as the index, keys unique', () => {
    const routes = voiceStudioChildRoutes();
    const paths = routes.map((r) => (r.props as { index?: boolean; path?: string }).index ? '(index)' : (r.props as { path: string }).path);
    expect(paths).toEqual(['(index)', 'agents', 'knowledge', 'lab', 'numbers', 'calls', 'trust', 'quality', 'costs']);
    expect(new Set(routes.map((r) => r.key)).size).toBe(routes.length);
  });

  it('the real admin route table mounts them under the literal /admin/voice-studio parent', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'routes', 'adminRoutes.tsx'), 'utf8');
    expect(src).toContain('<Route path="/admin/voice-studio" element={<VoiceStudioLayout />}>{voiceStudioChildRoutes()}</Route>');
  });
});
