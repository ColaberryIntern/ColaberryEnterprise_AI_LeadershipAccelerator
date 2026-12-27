import { readFileSync } from 'fs';
import { join } from 'path';
import { gateAllowsPath, pathToSection } from '../mgmtSectionGate';

/**
 * 2026-12-27: the portfolio review routes map to `career_review`, so a mentor (sections dashboard + career_review)
 * reaches them. Before this, /api/admin/career was unmapped and the gate refused it to every scoped role.
 *
 * Only the requireCareerReviewer routes are mapped. The rest of /api/admin/career is requireAdmin, which every staff
 * token passes (they all carry role 'admin'), so mapping one of them would give a mentor that route: the scope-grant
 * routes would let a mentor widen their own scope. The last test pins the two lists to the route file.
 */
const MENTOR = { role: 'admin', mgmt_role: 'mentor' };
const REVENUE = { role: 'admin', mgmt_role: 'revenue' };
const BROAD = { role: 'admin', mgmt_role: 'admin' };

const REVIEW_PATHS = [
  '/api/admin/career/review-queue',
  '/api/admin/career/review/rec-1/record',
  '/api/admin/career/review/rec-1',
  '/api/admin/career/portfolio-review-queue',
  '/api/admin/career/portfolio-review/enr-1/preview',
  '/api/admin/career/portfolio-review/enr-1',
];
const ADMIN_ONLY_PATHS = [
  '/api/admin/career/mentors/enr-1/scopes',
  '/api/admin/career/portfolio-page/enr-1/spotlight',
  '/api/admin/career/hire-headline-drafts',
  '/api/admin/career/hire-headline-drafts/enr-1',
];

describe('the portfolio review routes are open to a mentor, and nothing else under /api/admin/career is', () => {
  it.each(REVIEW_PATHS)('a mentor passes the gate on %s', (p) => {
    expect(pathToSection(p)).toBe('career_review');
    expect(gateAllowsPath(MENTOR, p)).toBe(true);
  });

  it.each(ADMIN_ONLY_PATHS)('a mentor is refused %s (admin-only: scope grants, spotlight, headlines)', (p) => {
    expect(pathToSection(p)).toBeNull();
    expect(gateAllowsPath(MENTOR, p)).toBe(false);
  });

  it.each(REVIEW_PATHS)('a scoped role without career_review is still refused %s', (p) => {
    expect(gateAllowsPath(REVENUE, p)).toBe(false);
  });

  it.each([...REVIEW_PATHS, ...ADMIN_ONLY_PATHS])('the broad admin role still passes %s', (p) => {
    expect(gateAllowsPath(BROAD, p)).toBe(true);
  });

  it('every requireCareerReviewer route is mapped, and every requireAdmin career route is not', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'routes', 'admin', 'careerReviewRoutes.ts'), 'utf8');
    const routes = [...src.matchAll(/router\.(?:get|post|put|patch|delete)\('([^']+)',\s*(\w+)/g)].map((m) => ({ path: m[1], guard: m[2] }));
    expect(routes.length).toBeGreaterThanOrEqual(REVIEW_PATHS.length + 3);
    for (const r of routes) {
      const concrete = r.path.replace(/:[A-Za-z]+/g, 'x');
      if (r.guard === 'requireCareerReviewer') expect({ path: r.path, section: pathToSection(concrete) }).toEqual({ path: r.path, section: 'career_review' });
      else expect({ path: r.path, guard: r.guard, section: pathToSection(concrete) }).toEqual({ path: r.path, guard: 'requireAdmin', section: null });
    }
  });
});
