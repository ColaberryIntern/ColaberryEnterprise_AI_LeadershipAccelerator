import { readFileSync } from 'fs';
import { join } from 'path';
import { pathToSection } from '../mgmtSectionGate';

/**
 * RV2.1: /api/admin/revenue-hub is enforced by its routes, not by this table (the People case).
 *
 * It serves three sections (revenue, leads, lead_queue); mapping it to any one would 403 the other
 * two. So it is AGNOSTIC in the gate, and every revenue-hub route must run requireAdmin then
 * requireAnyRevenueSection. These tests fail if either half of that bargain goes away.
 */
const gateSource = readFileSync(join(__dirname, '..', 'mgmtSectionGate.ts'), 'utf8');
const routeSource = readFileSync(join(__dirname, '..', '..', 'routes', 'admin', 'revenueHubRoutes.ts'), 'utf8');

describe('the revenue-hub path is enforced by its route', () => {
  it('is not mapped to a single section', () => {
    expect(pathToSection('/api/admin/revenue-hub')).toBeNull();
    expect(pathToSection('/api/admin/revenue-hub/summary')).toBeNull();
  });

  it('does not widen /api/admin/revenue, which stays a revenue path', () => {
    expect(pathToSection('/api/admin/revenue/payments')).toBe('revenue');
  });

  it('is listed as agnostic', () => {
    const agnostic = gateSource.slice(gateSource.indexOf('const AGNOSTIC'), gateSource.indexOf('function matchesPrefix'));
    expect(agnostic).toContain("'/api/admin/revenue-hub'");
  });

  it('every route on the router runs requireAdmin, then requireAnyRevenueSection, then its handler', () => {
    const routes = routeSource.match(/router\.(get|post|put|patch|delete)\([^\n]*/g) ?? [];
    expect(routes.length).toBeGreaterThan(0);
    for (const r of routes) expect(r).toMatch(/,\s*requireAdmin,\s*requireAnyRevenueSection,\s*async/);
  });

  it('RV2.4: every Today cash route runs requireAdmin, requireAnyRevenueSection, then the Revenue section check', () => {
    const today = readFileSync(join(__dirname, '..', '..', 'routes', 'admin', 'revenueHubTodayRoutes.ts'), 'utf8');
    const routes = today.match(/router\.(get|post|put|patch|delete)\([^\n]*/g) ?? [];
    expect(routes).toHaveLength(2);
    for (const r of routes) expect(r).toMatch(/,\s*requireAdmin,\s*requireAnyRevenueSection,\s*requireRevenueSection,\s*async/);
    expect(pathToSection('/api/admin/revenue-hub/target')).toBeNull();
  });

  it('reads sections from the token, never from the query', () => {
    expect(routeSource).toContain('adminAllowedSections(req.admin!)');
    expect(routeSource).not.toMatch(/req\.query\.sections/);
  });
});
