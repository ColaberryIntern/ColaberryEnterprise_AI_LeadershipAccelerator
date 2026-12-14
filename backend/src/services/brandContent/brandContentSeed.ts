import type { PublishOutcome, RuleSetDraft } from '../content/brandGovernanceSeed';
import { buildSeedPlan, type ProgramSeed, type SeedPlan } from './brandContentSeedPlan';

/**
 * Seed the Brand Content Engine's brand, its governance rules and its content program (BE1.2).
 *
 * IDEMPOTENT. Every step is find-or-create:
 * - the brand by (tenant, slug); an existing brand is never rewritten;
 * - the rules through `publishRuleSetIfChanged`, which publishes a new version only when the
 *   rules differ from the current one (a rerun reports `unchanged`);
 * - the program by brand_id; an existing program is never overwritten, so edits made in the admin
 *   survive a rerun.
 * Seeding twice therefore gives one brand, one current rule version and one program.
 *
 * OTHER BRANDS. A fingerprint (row count and hash) of every other brand's rows in brands,
 * brand_governance_rules and brand_content_programs is taken before and after; a difference
 * makes the run fail loudly. Nothing here writes to another brand, and the check proves it.
 *
 * FAILURE PATH. No retries: each write is one statement, and a failed run is finished by running
 * it again (the steps that completed are found, not repeated). `--undo` runs in one transaction and is
 * refused while the brand has any content item.
 */

export interface Fingerprint { count: number; hash: string }

export interface SeedRepo {
  findTenantId(slug: string): Promise<string | null>;
  findBrandId(tenantId: string, slug: string): Promise<string | null>;
  createBrand(row: { tenant_id: string; slug: string; name: string; timezone: string }): Promise<string>;
  publishRules(tenantId: string, brandId: string, draft: RuleSetDraft): Promise<PublishOutcome>;
  findProgramId(brandId: string): Promise<string | null>;
  createProgram(tenantId: string, brandId: string, program: ProgramSeed): Promise<string>;
  /** Rows belonging to every brand except `excludeBrandId` (null: all brands). */
  otherBrandsFingerprint(excludeBrandId: string | null): Promise<Fingerprint>;
  /** Every content_items row for the brand, any status (content_items.brand_id has no foreign key). */
  contentItemCount(brandId: string): Promise<number>;
  /** Removes the brand and everything this seed made for it, in one transaction. */
  removeBrand(brandId: string): Promise<Record<string, number>>;
}

export type SeedMode = 'apply' | 'dry' | 'undo';

/** CLI flags: none applies, --dry prints, --undo removes. Both at once is refused. */
export function parseMode(argv: readonly string[]): SeedMode {
  const dry = argv.includes('--dry');
  const undo = argv.includes('--undo');
  if (dry && undo) throw new Error('Use --dry or --undo, not both.');
  return undo ? 'undo' : dry ? 'dry' : 'apply';
}

export interface SeedReport {
  mode: SeedMode;
  brand: { slug: string; id: string | null; action: 'created' | 'exists' | 'would_create' | 'removed' | 'absent' };
  rules: { action: string; version: number | null };
  program: { action: 'created' | 'exists' | 'would_create' | 'removed' | 'absent' };
  otherBrands: { before: Fingerprint; after: Fingerprint; unchanged: boolean };
  removed?: Record<string, number>;
}

export class SeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedRefusedError';
  }
}

export async function runBrandContentSeed(repo: SeedRepo, mode: SeedMode, plan: SeedPlan = buildSeedPlan()): Promise<SeedReport> {
  const tenantId = await repo.findTenantId(plan.brand.tenantSlug);
  if (!tenantId) throw new SeedRefusedError(`Tenant "${plan.brand.tenantSlug}" not found. Run seedEcosystem first.`);

  let brandId = await repo.findBrandId(tenantId, plan.brand.slug);
  const before = await repo.otherBrandsFingerprint(brandId);
  const report: SeedReport = {
    mode,
    brand: { slug: plan.brand.slug, id: brandId, action: brandId ? 'exists' : 'would_create' },
    rules: { action: 'none', version: null },
    program: { action: 'would_create' },
    otherBrands: { before, after: before, unchanged: true },
  };

  if (mode === 'undo') return undo(repo, report, brandId);

  if (mode === 'dry') {
    report.program.action = brandId && (await repo.findProgramId(brandId)) ? 'exists' : 'would_create';
    report.rules.action = 'would_publish_if_changed';
    return report;
  }

  if (!brandId) {
    brandId = await repo.createBrand({ tenant_id: tenantId, slug: plan.brand.slug, name: plan.brand.name, timezone: plan.brand.timezone });
    report.brand = { slug: plan.brand.slug, id: brandId, action: 'created' };
  }
  const outcome = await repo.publishRules(tenantId, brandId, plan.rules);
  report.rules = { action: outcome.action, version: outcome.version };

  if (await repo.findProgramId(brandId)) {
    report.program.action = 'exists';
  } else {
    await repo.createProgram(tenantId, brandId, plan.program);
    report.program.action = 'created';
  }

  return checkOthers(repo, report, brandId);
}

async function undo(repo: SeedRepo, report: SeedReport, brandId: string | null): Promise<SeedReport> {
  if (!brandId) {
    report.brand.action = 'absent';
    report.program.action = 'absent';
    return report;
  }
  // Any content item at all, not only 'published': content_items.brand_id has no foreign key, so
  // removing the brand under a draft would orphan it (and leave it ungoverned), and statuses such as
  // publishing or partially_published have also gone out.
  const items = await repo.contentItemCount(brandId);
  if (items > 0) {
    throw new SeedRefusedError(`Brand "${report.brand.slug}" has ${items} content item(s). Undo is refused once the brand has any content; remove or move the items first.`);
  }
  report.removed = await repo.removeBrand(brandId);
  report.brand.action = 'removed';
  report.program.action = 'removed';
  return checkOthers(repo, report, brandId);
}

async function checkOthers(repo: SeedRepo, report: SeedReport, brandId: string): Promise<SeedReport> {
  const after = await repo.otherBrandsFingerprint(brandId);
  const unchanged = after.count === report.otherBrands.before.count && after.hash === report.otherBrands.before.hash;
  report.otherBrands = { before: report.otherBrands.before, after, unchanged };
  if (!unchanged) {
    throw new SeedRefusedError(`Other brands changed during the seed (before ${JSON.stringify(report.otherBrands.before)}, after ${JSON.stringify(after)}). Investigate before rerunning.`);
  }
  return report;
}
