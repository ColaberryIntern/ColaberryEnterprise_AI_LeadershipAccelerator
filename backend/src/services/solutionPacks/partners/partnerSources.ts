import QRCode from 'qrcode';
import { generateCode, qrSvgForUrl } from '../../synapseConnect/leadSourceService';
import type { FieldSourceRow, LeadSourceStore } from '../../synapseConnect/leadSourceStore';
import { svgDataUri } from '../packFlyer';
import { PACK_SLUG } from '../packSchema';
import type { PackStore } from '../packStore';
import { packUrl } from '../packUrls';
import { PartnerError, PROFILE_ID, partnerSlug, partnerSourceName } from './partnerRules';
import type { PartnerSourceStore, ProfileStore } from './partnerStores';

/**
 * A partner's personal code per pack (SP2.2). ensurePartnerSource is idempotent by slug partner-<pack>-<profile8>:
 * a second call returns the same row (created false). A slug that exists for another profile or pack is a Conflict and
 * is never changed. A generated code that collides draws again (5 tries, the createSource rule); a slug race with a
 * concurrent call re-reads the winner's row.
 *
 * Any pack status is allowed (a draft code is minted ahead of launch); the link only opens once the pack is live,
 * which the public route already enforces. The QR encodes the flyer URL and nothing else, via the flyer QR helper.
 */
export interface PartnerSourceDeps {
  sources: LeadSourceStore;
  partnerSources: PartnerSourceStore;
  packs: Pick<PackStore, 'findBySlug' | 'findById'>;
  profiles: ProfileStore;
  code?: () => string;
  base?: string;
}

export interface PartnerLink {
  source_id: string; source_slug: string; code: string; name: string;
  pack_slug: string; industry: string; pack_status: string; url: string;
  qr_svg_data_uri: string; qr_png_data_uri: string;
}

const ATTEMPTS = 5;

function sameOwner(row: FieldSourceRow, profileId: string, packId: string): boolean {
  return row.referral_profile_id === profileId && row.solution_pack_id === packId;
}

export async function ensurePartnerSource(profileId: string, packSlug: string, deps: PartnerSourceDeps): Promise<{ source: FieldSourceRow; created: boolean }> {
  if (!PROFILE_ID.safeParse(profileId).success) throw new PartnerError('ValidationError', 'bad partner id');
  if (!PACK_SLUG.test(packSlug)) throw new PartnerError('ValidationError', 'bad pack slug');
  const [profile, pack] = await Promise.all([deps.profiles.findById(profileId), deps.packs.findBySlug(packSlug)]);
  if (!profile) throw new PartnerError('NotFound', 'no referral partner with that id');
  if (!pack) throw new PartnerError('NotFound', `no solution pack ${packSlug}`);
  const slug = partnerSlug(pack.slug, profile.id);
  const existing = await deps.sources.findBySlug(slug);
  if (existing) {
    if (!sameOwner(existing, profile.id, pack.id)) throw new PartnerError('Conflict', 'that partner code slug belongs to another source');
    return { source: existing, created: false };
  }
  const registry = (await deps.sources.findDefault())?.lead_source_id ?? null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const res = await deps.sources.insert({
      slug, code: (deps.code ?? generateCode)(), name: partnerSourceName(profile.name, pack.industry), kind: 'standing',
      city: null, area: null, starts_on: null, ends_on: null, audience: null, primary_objective: null, secondary_objective: null,
      follow_up_preference: null, lead_source_id: registry, brand_event_id: null, created_by: null,
      solution_pack_id: pack.id, referral_profile_id: profile.id,
    });
    if ('row' in res) return { source: res.row, created: true };
    if (res.conflict === 'slug') {
      const winner = await deps.sources.findBySlug(slug);
      if (winner && sameOwner(winner, profile.id, pack.id)) return { source: winner, created: false };
      throw new PartnerError('Conflict', 'that partner code slug belongs to another source');
    }
    if (res.conflict !== 'code') throw new PartnerError('Conflict', `insert hit the ${res.conflict} key`);
  }
  throw new PartnerError('Conflict', `no unused generated code after ${ATTEMPTS} attempts`);
}

/** Every code of the partner with its link and QR (SVG and PNG data URIs). Codes whose pack is gone are skipped. */
export async function partnerLinks(profileId: string, deps: Pick<PartnerSourceDeps, 'partnerSources' | 'packs' | 'base'>): Promise<PartnerLink[]> {
  const rows = await deps.partnerSources.listByProfile(profileId);
  const out: PartnerLink[] = [];
  for (const s of rows) {
    if (!s.solution_pack_id) continue;
    const pack = await deps.packs.findById(s.solution_pack_id);
    if (!pack) continue;
    const url = packUrl(pack.slug, s.code, deps.base);
    const [svg, png] = await Promise.all([qrSvgForUrl(url), QRCode.toDataURL(url, { margin: 1, errorCorrectionLevel: 'M', width: 512 })]);
    out.push({
      source_id: s.id, source_slug: s.slug, code: s.code, name: s.name, pack_slug: pack.slug, industry: pack.industry,
      pack_status: pack.status, url, qr_svg_data_uri: svgDataUri(svg), qr_png_data_uri: png,
    });
  }
  return out;
}
