/**
 * SC8.3a: the admin one-click sign-in link (backend acceleratorService.getPortalLoginUrl) lands on
 * /portal/sign-in-as#t=<1-hour session>. The page test renders PortalSignInAsPage directly, so this pins the ROUTE:
 * it is in the portal route table, renders PortalSignInAsPage, and sits OUTSIDE the PortalProtectedRoute group (the
 * visitor is not signed in yet; the guard would send them to sign-in before the page could store the session).
 */
import fs from 'fs';
import path from 'path';

const strip = (s: string) => s.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const src = strip(fs.readFileSync(path.join(__dirname, '..', 'portalRoutes.tsx'), 'utf8'));

describe('the sign-in-as route', () => {
  const route = '<Route path="/portal/sign-in-as" element={<PortalSignInAsPage />} />';

  it('is in the portal route table and renders PortalSignInAsPage', () => {
    expect(src.split(route)).toHaveLength(2);
    expect(src).toMatch(/const PortalSignInAsPage = lazy\(\(\) => import\('\.\.\/pages\/portal\/PortalSignInAsPage'\)\);/);
  });

  it('is declared before (outside) the PortalProtectedRoute group', () => {
    const guard = src.indexOf('<Route element={<PortalProtectedRoute />}>');
    expect(guard).toBeGreaterThan(-1);
    expect(src.indexOf(route)).toBeGreaterThan(-1);
    expect(src.indexOf(route)).toBeLessThan(guard);
  });
});
