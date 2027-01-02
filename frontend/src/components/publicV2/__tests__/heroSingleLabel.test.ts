import fs from 'fs';
import path from 'path';

/**
 * W19 (Ali, 2026-11-17): "All of the small titles on each page have duplicate titles."
 *
 * The pages printed "HOME / SERVICES" and then "SERVICES" again as a small label above the
 * title. A page with a breadcrumb now shows ONE small line above its title: the breadcrumb.
 * Read from the source, between the breadcrumb and the first <h1>, so a label added back
 * anywhere in that stretch fails here.
 */
const SRC = path.join(__dirname, '..', '..', '..');
/* [file, breadcrumb class, small-label pattern]. The v6 pages (Aleem's markup) use his classes. */
const PAGES: readonly (readonly [string, string, RegExp])[] = [
  ['pages/publicV2/servicesV6/ServicesHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label/],
  ['pages/publicV2/servicesV6/ServiceDetailHero.tsx', 'b-crumbs', /b-eyebrow|overline|c-label/],
  ['pages/publicV2/howItWorksV6/HowHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label/],
  ['pages/publicV2/platformV6/PlatformHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label/],
  ['pages/publicV2/pricingV6/PricingHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label/],
  ['pages/publicV2/tryV6/FreeWorkspaceHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label|c-kicker/],
  ['pages/publicV2/demoPilotV6/DemoPilotHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label|c-kicker/],
  ['pages/publicV2/bookV6/BookHeroBand.tsx', 'b-crumbs', /b-eyebrow|overline|c-label|c-kicker/],
];

describe('W19: one small line above each page title', () => {
  for (const [file, crumbClass, label] of PAGES) {
    it(`${file}: the breadcrumb is the only label before the title`, () => {
      const s = fs.readFileSync(path.join(SRC, file), 'utf8');
      const crumb = s.indexOf(crumbClass);
      expect(crumb).toBeGreaterThan(-1);
      const h1 = s.indexOf('<h1', crumb);
      expect(h1).toBeGreaterThan(crumb);
      const between = s.slice(s.indexOf('</p>', crumb) + 4, h1);
      expect(between).not.toMatch(label);
    });
  }
});
