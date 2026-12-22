import { readFileSync } from 'fs';
import { join } from 'path';
import { ATTENTION_PATH, CASH_TODAY_PATH, LENS_KEYS, TARGET_MAX_DOLLARS, TARGET_PATH } from '../todayApi';
import { LENS_DEFS } from '../todayModel';

/**
 * RV2.4: the frontend cannot import backend code, so agreement with the attention and cash-today endpoints is
 * asserted against the backend source: paths, lens keys, the target cap, and which sections see each lens.
 */
const backend = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', '..', 'backend', 'src', ...p), 'utf8');

describe('Today agrees with its endpoints', () => {
  it('calls the paths the routes serve', () => {
    expect(backend('routes', 'admin', 'revenueHubRoutes.ts')).toContain(`REVENUE_HUB_ATTENTION_PATH = '${ATTENTION_PATH}'`);
    const today = backend('routes', 'admin', 'revenueHubTodayRoutes.ts');
    expect(today).toContain(`CASH_TODAY_PATH = '${CASH_TODAY_PATH}'`);
    expect(today).toContain(`TARGET_PATH = '${TARGET_PATH}'`);
  });

  it('knows the same lenses, in the same order', () => {
    const src = backend('services', 'revenueHub', 'attention', 'attentionConfig.ts');
    const line = src.match(/export const LENSES = \[([^\]]*)\]/);
    expect([...line![1].matchAll(/'([a-z]+)'/g)].map((x) => x[1])).toEqual([...LENS_KEYS]);
    expect(LENS_DEFS.map((l) => l.id)).toEqual([...LENS_KEYS]);
  });

  it('a lens is shown to exactly the sections that see at least one of its rules', () => {
    const src = backend('services', 'revenueHub', 'attention', 'attentionConfig.ts');
    const groups: Record<string, string[]> = {};
    for (const [, name, body] of src.matchAll(/const ([A-Z_]+): readonly SectionKey\[\] = \[([^\]]*)\]/g)) groups[name] = [...body.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    const seen: Record<string, Set<string>> = {};
    for (const [, lens, sections] of src.matchAll(/lens: '([a-z]+)', when: '[a-z]+', sections: (\[[^\]]*\]|[A-Z_]+)/g)) {
      const list = sections.startsWith('[') ? [...sections.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) : groups[sections];
      expect(list).toBeDefined();
      seen[lens] = new Set([...(seen[lens] ?? []), ...list]);
    }
    for (const l of LENS_DEFS) expect([l.id, [...l.sections].sort()]).toEqual([l.id, [...(seen[l.id] ?? [])].sort()]);
  });

  it('caps the target where the server does', () => {
    expect(backend('services', 'revenueHub', 'today', 'targetStore.ts')).toContain('TARGET_MAX_DOLLARS = 100_000_000');
    expect(TARGET_MAX_DOLLARS).toBe(100_000_000);
  });
});
