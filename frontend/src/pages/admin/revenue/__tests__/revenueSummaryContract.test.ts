import { readFileSync } from 'fs';
import { join } from 'path';
import { SUMMARY_ADMIN_ROLES, SUMMARY_FIELD_KEYS, SUMMARY_PATH } from '../revenueSummary';

/**
 * RV2.2: the frontend cannot import backend code, so agreement with the RV2.1 endpoint is asserted
 * against the backend source: the field keys, the path, and the roles requireAdmin admits (a login
 * outside them is never asked for, because its 403 would raise a toast).
 */
const backend = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', 'backend', 'src', ...p), 'utf8');

describe('the strip agrees with the summary endpoint', () => {
  it('names the same twelve fields, in the same order', () => {
    const src = backend('services', 'revenueHub', 'revenueHubFields.ts');
    const block = src.slice(src.indexOf('export const FIELD_KEYS'), src.indexOf('] as const'));
    expect([...block.matchAll(/'([A-Za-z0-9]+)'/g)].map((x) => x[1])).toEqual([...SUMMARY_FIELD_KEYS]);
  });

  it('calls the path the route serves', () => {
    expect(backend('routes', 'admin', 'revenueHubRoutes.ts')).toContain(`REVENUE_HUB_SUMMARY_PATH = '${SUMMARY_PATH}'`);
  });

  it('asks only for the roles requireAdmin admits', () => {
    const line = backend('middlewares', 'authMiddleware.ts').match(/const ADMIN_ROLES = new Set\(\[([^\]]*)\]\)/);
    expect(line).not.toBeNull();
    expect([...line![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort()).toEqual([...SUMMARY_ADMIN_ROLES].sort());
  });
});
