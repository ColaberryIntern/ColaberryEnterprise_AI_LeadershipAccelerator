import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import SeoV2 from '../../components/publicV2/SeoV2';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import { SERVICE_SHAPES } from '../../config/v2Pricing';
import { getServicePage, LEGACY_SERVICE_REDIRECTS } from '../../config/v2ServicePages';
import type { ServicePage } from '../../config/v2ServicePages';
import NotFoundPage from '../NotFoundPage';
import ServicesHeroBand from './servicesV6/ServicesHeroBand';
import ServicesProgramsBand from './servicesV6/ServicesProgramsBand';
import ServicesCompareBand from './servicesV6/ServicesCompareBand';
import ServicesFaqBand from './servicesV6/ServicesFaqBand';
import ServiceDetailHero from './servicesV6/ServiceDetailHero';
import { WhatBand, ProcessBand, ContrastBand, FaqBand, OthersBand } from './servicesV6/ServiceDetailBands';
import { SERVICES_LINKS } from './servicesV6/servicesV6Links';
/*
 * Kept imported although the v6 pages use none of its classes: App.tsx imports this page
 * eagerly, so this sheet has always been in the main CSS bundle, and other V2 pages lean on its
 * shared primitives without importing it (StoryDetailV2: .cbv2-pagehero, .cbv2-breadcrumb; see
 * App.tsx above the stories/:slug route). Every rule in it is scoped to cbv2- classes the v6
 * Services pages do not carry. It goes when those pages are ported (Release 3).
 */
import './servicesV2.css';

/**
 * ServicesV2 (/services) and ServiceDetailV2 (/services/:slug): Aleem's v6 Services pages
 * (WS2.1; kit src/pages/services.html, services-build.html, services-guide.html,
 * services-train.html), band for band, in his order, on the live addresses.
 *
 * THE DATA IS THE LIVE DATA. The words on the service pages come from v2ServicePages.ts and the
 * commercial shapes from SERVICE_SHAPES (v2Pricing.ts), the sources the live pages read; the
 * comparison (new on /services in this design) is the live COMPARE_ROWS. His JSON supplies only
 * what the live data has no field for: the "What it is" pictures and two headings. No figure,
 * name or claim is added: no price renders on any Services page (ServicesV2.test.tsx).
 *
 * `data-v6` marks the page root, as on Home (pageBase.css and boxModel.css give his markup its
 * ground). Section backgrounds come from surfaceClasses(), the port of his build.py surfaces(),
 * given his source classes; ServicesV2.test.tsx holds the result to his dist/.
 *
 * Routes: '/services' and each live slug are in V6_PORTED_ROUTES (dark theme, motion layer via
 * `.lp-hero`). The five retired slugs still redirect (LEGACY_SERVICE_REDIRECTS), and any other
 * slug renders the app's 404 page, in the light theme, since it is not a ported route.
 */

const PLAIN = 'b-section lp-sec';
const ALT = 'b-section b-section--alt lp-sec';

export function ServicesV2(): React.ReactElement {
  const [, programs, , faq] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero' },
    { className: ALT },
    { className: PLAIN, id: 'compare', holdsStickyColumn: true },
    { className: ALT },
  ]);
  return (
    <>
      <SeoV2
        title="Build. Guide. Train."
        description={
          'Three ways to move your company to AI with Claude Code: we build you a custom ' +
          'application, we guide your team to automate your workflows, or we train your ' +
          'people into Forward Deployed Engineers.'
        }
      />
      <div data-v6="">
        <ServicesHeroBand />
        <ServicesProgramsBand className={programs} />
        <ServicesCompareBand className={PLAIN} />
        <ServicesFaqBand className={faq} />
        <CtaV6 demoPilot={SERVICES_LINKS.demoPilot} startTraining={SERVICES_LINKS.startTraining} />
      </div>
    </>
  );
}

/**
 * His source classes for a service page's sections, in order (kit src/pages/services-*.html as
 * tools/generate.py writes them). The list pair (Build, Guide) is a dark island; Train's note
 * pair and, with no questions band after it, the band that follows sit on the alternate ground.
 */
export function detailSurfaces(page: ServicePage): { what: string; process: string; contrast: string; faq: string; others: string } {
  const island = !!(page.contrastNo.items && page.contrastYes.items);
  const hasFaq = page.faqs.length > 0;
  const list = [
    { className: 'b-section lp-sec lp-hero c-heroSec' },
    { className: ALT },
    { className: PLAIN },
    island ? { className: 'b-section lp-sec lp-island', hasDataTheme: true } : { className: ALT },
    ...(hasFaq ? [{ className: PLAIN }] : []),
    { className: hasFaq ? PLAIN : ALT },
  ];
  const c = surfaceClasses(list);
  return { what: c[1], process: c[2], contrast: c[3], faq: hasFaq ? c[4] : '', others: c[c.length - 1] };
}

export function ServiceDetailV2(): React.ReactElement {
  const { slug } = useParams<{ slug: string }>();

  /*
      A retired slug resolves before anything renders. `replace` keeps the dead
      URL out of the visitor's back button, so pressing back from Build does not
      bounce them through /services/claude-production-pilot again.
  */
  const redirectTo = slug ? LEGACY_SERVICE_REDIRECTS[slug] : undefined;
  if (redirectTo) {
    return <Navigate to={`/services/${redirectTo}`} replace />;
  }

  const page = slug ? getServicePage(slug) : undefined;
  const shape = page ? SERVICE_SHAPES.find((s) => s.key === page.slug) : undefined;
  if (!page || !shape) return <NotFoundPage />;

  const cls = detailSurfaces(page);
  return (
    <>
      <SeoV2 title={`${page.verb}. ${page.promise}`} description={page.lede} />
      <div data-v6="">
        <ServiceDetailHero page={page} shape={shape} />
        <WhatBand page={page} className={cls.what} />
        <ProcessBand page={page} className={cls.process} />
        <ContrastBand page={page} className={cls.contrast} />
        <FaqBand page={page} className={cls.faq} />
        <OthersBand page={page} className={cls.others} />
        <CtaV6 demoPilot={SERVICES_LINKS.demoPilot} startTraining={SERVICES_LINKS.startTraining} />
      </div>
    </>
  );
}

export default ServicesV2;
