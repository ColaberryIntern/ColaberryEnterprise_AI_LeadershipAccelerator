import fs from 'fs';
import path from 'path';

/**
 * The source text of every admin route module, for tests that check a route EXISTS by reading the route files.
 * AN2.2 split the admin routes across routes/adminRoutes.tsx, routes/revenueRoutes.tsx and routes/hubRoutes/*.tsx;
 * a reader that named two files would stop seeing every moved route without failing for the right reason. Reading
 * the whole hubRoutes folder means the next hub module is seen without anyone remembering to add it here.
 */
const ROUTES_DIR = path.join(__dirname, '..', '..');

export function adminRouteFiles(): string[] {
  const hubDir = path.join(ROUTES_DIR, 'hubRoutes');
  const hubs = fs.readdirSync(hubDir).filter((f) => f.endsWith('.tsx')).sort().map((f) => path.join(hubDir, f));
  return [path.join(ROUTES_DIR, 'adminRoutes.tsx'), path.join(ROUTES_DIR, 'revenueRoutes.tsx'), ...hubs];
}

export function adminRouteSource(): string {
  return adminRouteFiles().map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}
