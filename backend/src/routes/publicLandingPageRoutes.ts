import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { renderLandingPage } from '../services/marketing/landingPageRenderer';
import { parseLandingPageContent } from '../schemas/landingPageContentSchema';
import { metaPixelCspAdditions } from '../services/marketing/landingPagePixel';
import { isSnackbarEnabled, parseSnackbarConfig } from '../services/marketing/landingPageSnackbar';
import { randomBytes } from 'crypto';
import { BRAND_PAGE_PATH, BRAND_PAGE_SLUG, brandPageContent } from '../services/brandContent/landingPage';
import { ENGINE_BRAND } from '../services/brandContent/engineBrand';

/**
 * GET /lp/:brand/:slug — a hosted landing page, served to strangers.
 *
 * ── MOUNT POSITION IS CORRECTNESS, NOT STYLE ──
 * This MUST be mounted above `adminRoutes`. `adminRoutes` is mounted with no path prefix and
 * chains sub-routers that call `router.use(requireAdmin)` unscoped, so anything mounted after it
 * 401s. `/i/:tag` sat below it from 2026-08-27 to 2026-09-11 and 401'd every visitor. A landing
 * page is the destination of a social post: a 401 here means every click on every campaign
 * lands on an auth error. `publicLandingPageRoutes.test.ts` pins both orders.
 *
 * ── WHAT IS SERVED, AND WHAT IS NOT ──
 * Only `kind = 'hosted'` AND `status = 'published'`. Everything else is a 404, including a
 * draft that exists. A draft is unreviewed copy: serving it because someone guessed the URL
 * would publish by accident, so "exists but is not published" and "does not exist" deliberately
 * look identical from outside. The 17 legacy `external_path` rows are not pages at all - they
 * are paths on sites hosted elsewhere - so they 404 here too.
 *
 * ── FAIL-CLOSED ON CONTENT ──
 * The tracked-link redirect fails soft on its click write and closed on its destination. The
 * same split applies here: content that does not parse is a 404 with a logged error, never a
 * half-rendered page. A published row whose content is unparseable is a bug upstream (the DB
 * CHECK only proves content is non-empty, not that it is renderable), and a blank or partial
 * public page is worse than a missing one.
 *
 * ── `:brand` IS A BRAND SLUG, AND THE BROWSER NEVER NAMES ITS OWN TENANT ──
 * `:brand` is user input. It is resolved to a real brand row and a miss is a 404; nothing from
 * the path is trusted as a tenant identifier. Brand slugs are values like `colaberry-training`
 * and `colaberry-enterprise` - not `site_slug` values like `enterprise`, which are a different
 * grain and live in their own column on the row.
 */

// Same shape as the other public endpoints: generous enough for a real campaign spike, low
// enough that this is not a free HTML-rendering CPU faucet.
const landingPageRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => { res.status(429).send('Too Many Requests'); },
});

/**
 * A malformed slug and an unknown slug both return 404, never 400. A different status for "wrong
 * shape" would let someone map the slug alphabet without ever guessing a real page - the same
 * reasoning as the tracked-link redirect's param handling.
 */
const paramsSchema = z.object({
  brand: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,159}$/),
});

function logJson(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'public-landing-page',
    event,
    outcome: level === 'error' ? 'failure' : 'success',
    context,
  });
  if (level === 'error') console.error(line);
  else console.log(line);
}

/** The absolute URL of this request, for the canonical link and the OG url. */
function absoluteUrl(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  return host ? `${proto}://${host}${req.path}` : req.path;
}

const router = Router();

router.get('/lp/:brand/:slug', landingPageRateLimiter, async (req: Request, res: Response) => {
  const parsedParams = paramsSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(404).type('html').send('<!doctype html><title>Not found</title><p>Not found.');
    return;
  }
  await servePage(req, res, parsedParams.data.brand, parsedParams.data.slug);
});

/** The brand's page at its own short address (BE7.2). Same row, same rules: a draft is a 404 here too. */
router.get(BRAND_PAGE_PATH, landingPageRateLimiter, async (req: Request, res: Response) => {
  await servePage(req, res, ENGINE_BRAND.slug, BRAND_PAGE_SLUG);
});

/** The page's security and cache headers. Split out of servePage to keep it under the 100-line ceiling. */
function setPageHeaders(res: Response, metaPixelId: string | null | undefined, cspNonce: string, personal: boolean): void {
  // The app-wide helmet default CSP would block the inline <style>, so it is overridden per
  // response - the same approach the unsubscribe page uses. `script-src 'self'` is what lets
  // /v1/track.js load while leaving no room for an inline script, which matters on a page
  // built from operator-supplied content.
  // Built from a base policy plus whatever the pixel needs, so a brand with NO pixel keeps the
  // strictest policy this page has always had. The relaxation is scoped to pages that actually
  // carry a third-party tag rather than applied to every landing page in the estate.
  const scriptSrc = ["'self'"];
  for (const [directive, value] of metaPixelCspAdditions(metaPixelId, cspNonce)) {
    if (directive === 'script-src') scriptSrc.push(value);
  }
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "img-src 'self' https: data:",
      "font-src 'self'",
      `script-src ${scriptSrc.join(' ')}`,
      "connect-src 'self' https:",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Short, shared cache: a campaign page gets hammered after a post goes out, but an operator
  // who fixes a typo should not wait an hour to see it.
  res.setHeader('Cache-Control', personal ? 'private, no-store' : 'public, max-age=60, s-maxage=300');
}

async function servePage(req: Request, res: Response, brandSlug: string, slug: string): Promise<void> {
  try {
    // Lazily imported inside the handler, like the tracked-link redirect, so this router can be
    // mounted (and its ordering tested) without pulling the model layer in at import time.
    const { LandingPage, Brand } = await import('../models');

    const brand = await Brand.findOne({ where: { slug: brandSlug } });
    if (!brand) {
      res.status(404).type('html').send('<!doctype html><title>Not found</title><p>Not found.');
      return;
    }

    const page = await LandingPage.findOne({
      where: { brand_id: brand.id, slug, kind: 'hosted', status: 'published' },
    });
    if (!page) {
      res.status(404).type('html').send('<!doctype html><title>Not found</title><p>Not found.');
      return;
    }

    const content = parseLandingPageContent(page.content);
    if (!content.ok) {
      // Fail closed: a published page whose content will not parse is a bug, and a blank public
      // URL is worse than a missing one. Loud in the log, 404 to the visitor.
      logJson('error', 'landing_page_content_unrenderable', {
        brand_slug: brandSlug, slug, problems: content.problems.slice(0, 10),
        impact: 'a published landing page is serving 404 because its content does not match the schema',
      });
      res.status(404).type('html').send('<!doctype html><title>Not found</title><p>Not found.');
      return;
    }

    // The brand's page has live parts: the next Monday session, its latest video, and buttons that carry the visitor's
    // tracked link to the form. Every other page is served exactly as stored.
    const isBrandPage = brandSlug === ENGINE_BRAND.slug;
    const shown = isBrandPage ? await brandPageContent(content.content, brand.id, req.query as Record<string, unknown>) : content.content;

    // One nonce per RESPONSE, minted here because the same string has to appear in both the
    // markup and the Content-Security-Policy header. 16 random bytes: a guessable nonce is the
    // same as no nonce, since an injected script could simply carry it.
    const cspNonce = randomBytes(16).toString('base64');

    // Snack bar: brand default, overridden per page. Resolved here so the renderer stays a pure
    // function of its input. Config that will not parse renders with defaults (logged by the feed).
    const snackbar = isSnackbarEnabled(brand.snackbar_default_enabled, page.snackbar_enabled)
      ? { brandSlug, pageSlug: slug, config: parseSnackbarConfig(page.snackbar_config).config }
      : null;

    const { html, branded } = renderLandingPage({
      content: shown,
      brand: {
        name: brand.name,
        default_theme_key: brand.default_theme_key,
        meta_pixel_id: brand.meta_pixel_id,
      },
      siteSlug: page.site_slug,
      pageUrl: absoluteUrl(req),
      cspNonce,
      snackbar,
    });

    if (!page.site_slug) {
      // Not fatal to the page, but it means this view is invisible to the analytics, which is
      // precisely the "full tracking" requirement failing quietly. Say so.
      logJson('warn', 'landing_page_untracked', {
        brand_slug: brandSlug, slug,
        impact: 'no site_slug on the row, so the tracker is omitted and this view is not recorded',
      });
    }

    // Except when the address has a query on the brand's page: its buttons then belong to one visitor's link.
    setPageHeaders(res, brand.meta_pixel_id, cspNonce, isBrandPage && Object.keys(req.query).length > 0);
    res.status(200).type('html').send(html);

    logJson('info', 'landing_page_served', { brand_slug: brandSlug, slug, branded, site_slug: page.site_slug });
  } catch (err: unknown) {
    logJson('error', 'landing_page_failed', {
      brand_slug: brandSlug, slug,
      error_class: err instanceof Error ? err.constructor.name : 'Unknown',
      message: err instanceof Error ? err.message : String(err),
    });
    res.status(500).type('html').send('<!doctype html><title>Error</title><p>Something went wrong.');
  }
}

export default router;
