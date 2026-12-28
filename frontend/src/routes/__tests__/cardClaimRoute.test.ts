/**
 * SC8.4: the card's sign-in link lands on /portal/client/card/:sessionId. A page test renders CardClaimPage directly,
 * so this pins the ROUTE: it exists in the portal route table, renders CardClaimPage, and sits OUTSIDE the
 * PortalProtectedRoute group (that guard drops `next` on its way to sign-in and can ask for a phone number before the
 * claim runs; the page guards itself). portalPages.routed.test.ts only proves the page file is imported.
 */
import fs from 'fs';
import path from 'path';

const strip = (s: string) => s.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const src = strip(fs.readFileSync(path.join(__dirname, '..', 'portalRoutes.tsx'), 'utf8'));

describe('the card claim route', () => {
  const route = '<Route path="/portal/client/card/:sessionId" element={<CardClaimPage />} />';

  it('is in the portal route table and renders CardClaimPage', () => {
    expect(src.split(route)).toHaveLength(2);
    expect(src).toMatch(/const CardClaimPage = lazy\(\(\) => import\('\.\.\/pages\/portal\/CardClaimPage'\)\);/);
  });

  it('is declared before (outside) the PortalProtectedRoute group', () => {
    const guard = src.indexOf('<Route element={<PortalProtectedRoute />}>');
    expect(guard).toBeGreaterThan(-1);
    expect(src.indexOf(route)).toBeGreaterThan(-1);
    expect(src.indexOf(route)).toBeLessThan(guard);
  });
});
