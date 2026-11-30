// AO9.2 the integration guide cannot drift from the code: its generated block equals a fresh render, and every endpoint
// the contract lists is really registered on that method and path.
import fs from 'fs';
import path from 'path';
import { BEGIN, CONTRACT, END, renderContract, withContract } from '../agentContract';
import adminOpsRouter from '../../../routes/admin/admissionsOpsRoutes';

const GUIDE = path.resolve(__dirname, '..', '..', '..', '..', '..', 'docs', 'admissions-ops', 'AGENT_INTEGRATION.md');
const norm = (t: string) => t.replace(/\r\n/g, '\n');

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
function routes(stack: Layer[]): Array<{ method: string; path: string }> {
  return stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => ({ method: m.toUpperCase(), path: l.route!.path })) : l.handle?.stack ? routes(l.handle.stack) : []));
}

describe('AO9.2 the agent integration guide', () => {
  it('the generated block in the guide equals a fresh render (regenerate with withContract when the code changes)', () => {
    const doc = norm(fs.readFileSync(GUIDE, 'utf8'));
    const block = doc.slice(doc.indexOf(BEGIN), doc.indexOf(END) + END.length);
    expect(block).toBe(renderContract());
    expect(withContract(doc)).toBe(doc);
  });
  it('every listed endpoint is registered on that method and path, under the admissions_ops section', () => {
    const live = routes((adminOpsRouter as unknown as { stack: Layer[] }).stack);
    for (const e of CONTRACT) {
      const full = `/api/admin/admissions-ops${e.path}`;
      expect({ endpoint: `${e.method} ${e.path}`, registered: live.some((r) => r.method === e.method && r.path === full) }).toEqual({ endpoint: `${e.method} ${e.path}`, registered: true });
    }
  });
  it('the render is deterministic and documents every schema the contract names', () => {
    expect(renderContract()).toBe(renderContract());
    const r = renderContract();
    for (const e of CONTRACT) expect(r).toContain(`### \`${e.method} ${e.path}\``);
    expect(r).toContain('Each event (`data:` line):');
  });
});
