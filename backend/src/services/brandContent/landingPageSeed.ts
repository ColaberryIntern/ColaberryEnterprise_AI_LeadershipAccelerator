import { parseLandingPageContent, type LandingPageContentShape } from '../../schemas/landingPageContentSchema';
import { disallowedCtaHrefs } from '../marketing/landingPageCtaPolicy';
import { ENGINE_BRAND } from './engineBrand';
import { BRAND_PAGE_SLUG } from './landingPage';
import { LANDING_PAGE_COPY } from './landingPageCopy';

/**
 * Puts the brand's landing page into the builder (BE7.2).
 *
 * IDEMPOTENT. One page per (brand, slug). An existing page's copy is never rewritten, so Ali's edits survive a rerun. The
 * default makes a DRAFT, which nobody outside can open; `publish` is a separate word because it puts the page in public.
 * Publishing a page that is already public changes nothing. `unpublish` takes it back to a draft.
 *
 * FAILURE. Each write is one statement; a failed run is finished by running it again. Nothing retries.
 */
export type PageSeedMode = 'dry' | 'draft' | 'publish' | 'unpublish';
export interface PageRow { id: string; status: string; content: unknown }
export interface PageSeedRepo {
  brand(): Promise<{ id: string; tenantId: string; themeKey: string | null } | null>;
  page(brandId: string): Promise<PageRow | null>;
  create(row: { tenantId: string; brandId: string; content: LandingPageContentShape }): Promise<string>;
  setStatus(id: string, status: 'published' | 'draft'): Promise<void>;
  setTheme(brandId: string, key: string): Promise<void>;
}
export interface PageSeedReport { mode: PageSeedMode; page: 'created' | 'exists' | 'would_create'; status: string; changed: boolean }

export class PageSeedError extends Error { constructor(m: string) { super(m); this.name = 'PageSeedError'; } }

export function parsePageMode(argv: readonly string[]): PageSeedMode {
  const picked = (['dry', 'publish', 'unpublish'] as const).filter((m) => argv.includes(`--${m}`));
  if (picked.length > 1) throw new PageSeedError('Use one of --dry, --publish or --unpublish.');
  const unknown = argv.filter((a) => !['--dry', '--publish', '--unpublish'].includes(a));
  if (unknown.length) throw new PageSeedError(`Unknown argument: ${unknown.join(' ')}`);
  return picked[0] ?? 'draft';
}

/** Everything that would stop the page being served, so a broken page is refused here and not found by a visitor. */
export function checkPage(content: unknown): LandingPageContentShape {
  const parsed = parseLandingPageContent(content);
  if (!parsed.ok) throw new PageSeedError(`The page does not match the builder's format: ${parsed.problems.join('; ')}`);
  const bad = disallowedCtaHrefs(parsed.content);
  if (bad.length) throw new PageSeedError(`Buttons that do not go to a sign-up page: ${bad.join(', ')}`);
  return parsed.content;
}

export async function seedLandingPage(repo: PageSeedRepo, mode: PageSeedMode, copy: LandingPageContentShape = LANDING_PAGE_COPY): Promise<PageSeedReport> {
  const brand = await repo.brand();
  if (!brand) throw new PageSeedError(`Brand "${ENGINE_BRAND.slug}" not found. Run seedBrandContentEngine first.`);
  const existing = await repo.page(brand.id);
  if (mode === 'dry') return { mode, page: existing ? 'exists' : 'would_create', status: existing?.status ?? 'draft', changed: false };
  if (mode === 'unpublish' && !existing) throw new PageSeedError(`There is no "${BRAND_PAGE_SLUG}" page to take down.`);

  const content = checkPage(existing ? existing.content : copy);
  let id = existing?.id ?? '';
  let status = existing?.status ?? 'draft';
  let changed = false;
  if (!existing) { id = await repo.create({ tenantId: brand.tenantId, brandId: brand.id, content }); changed = true; }
  // Only when the brand has no theme yet: a theme somebody chose is theirs.
  if (!brand.themeKey) { await repo.setTheme(brand.id, ENGINE_BRAND.slug); changed = true; }
  const want = mode === 'publish' ? 'published' : mode === 'unpublish' ? 'draft' : status;
  if (want !== status) { await repo.setStatus(id, want as 'published' | 'draft'); status = want; changed = true; }
  return { mode, page: existing ? 'exists' : 'created', status, changed };
}
