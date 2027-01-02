import { REGISTRY } from '../../../synapseConnect/__tests__/memoryLeadSourceStore';
import { qrSvgForUrl } from '../../../synapseConnect/leadSourceService';
import { ensurePartnerSource, partnerLinks } from '../partnerSources';
import { NOBODY, PARTNER_A, PARTNER_B, partnerWorld } from './memoryPartnerWorld';

/** SP2.2: one standing code per (partner, pack), idempotent by slug; its link and QR are the flyer URL. */

describe('ensurePartnerSource', () => {
  it('creates a standing source on the pack, tagged with the partner, named "<partner> (<industry>)"', async () => {
    const { deps, packs } = partnerWorld();
    const { source, created } = await ensurePartnerSource(PARTNER_A, 'insurance', deps);
    expect(created).toBe(true);
    expect(source).toMatchObject({
      slug: 'partner-insurance-a1b2c3d4', kind: 'standing', name: 'Pat Example (insurance agency)', code: 'pc0001',
      solution_pack_id: packs.rows[0].id, referral_profile_id: PARTNER_A, lead_source_id: REGISTRY, created_by: null,
    });
  });

  it('is idempotent: a second call returns the same row and inserts nothing', async () => {
    const { deps, sources } = partnerWorld();
    const first = await ensurePartnerSource(PARTNER_A, 'insurance', deps);
    const inserts = sources.inserts;
    const again = await ensurePartnerSource(PARTNER_A, 'insurance', deps);
    expect(again).toEqual({ source: first.source, created: false });
    expect(sources.inserts).toBe(inserts);
  });

  it('two concurrent calls end with one source', async () => {
    const { deps, sources } = partnerWorld();
    const [a, b] = await Promise.all([ensurePartnerSource(PARTNER_A, 'insurance', deps), ensurePartnerSource(PARTNER_A, 'insurance', deps)]);
    expect(a.source.id).toBe(b.source.id);
    expect(sources.rows.filter((r) => r.referral_profile_id === PARTNER_A)).toHaveLength(1);
  });

  it('one code per pack: the same partner on two packs gets two sources; two partners never share one', async () => {
    const { deps } = partnerWorld();
    const ins = await ensurePartnerSource(PARTNER_A, 'insurance', deps);
    const den = await ensurePartnerSource(PARTNER_A, 'dental', deps);
    const other = await ensurePartnerSource(PARTNER_B, 'insurance', deps);
    expect(new Set([ins.source.id, den.source.id, other.source.id]).size).toBe(3);
    expect(den.source.name).toBe('Pat Example (Dental offices)');
  });

  it('a generated code that collides draws again', async () => {
    const { deps } = partnerWorld();
    const draws = ['card', 'card', 'fresh1'];
    const { source } = await ensurePartnerSource(PARTNER_A, 'insurance', { ...deps, code: () => draws.shift() as string });
    expect(source.code).toBe('fresh1');
  });

  it('a slug held by another source is a Conflict and is left untouched', async () => {
    const { deps, sources } = partnerWorld();
    await sources.insert({ slug: 'partner-insurance-a1b2c3d4', code: 'keepme', name: 'Something else', kind: 'walk', city: null, area: null, starts_on: null,
      ends_on: null, audience: null, primary_objective: null, secondary_objective: null, follow_up_preference: null, lead_source_id: null, brand_event_id: null, created_by: null });
    await expect(ensurePartnerSource(PARTNER_A, 'insurance', deps)).rejects.toMatchObject({ errorClass: 'Conflict' });
    expect(sources.rows.find((r) => r.code === 'keepme')?.name).toBe('Something else');
  });

  it('refuses a bad id, an unknown partner and an unknown pack', async () => {
    const { deps } = partnerWorld();
    await expect(ensurePartnerSource('nope', 'insurance', deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(ensurePartnerSource(PARTNER_A, 'Bad Slug!', deps)).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(ensurePartnerSource(NOBODY, 'insurance', deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
    await expect(ensurePartnerSource(PARTNER_A, 'plumbing', deps)).rejects.toMatchObject({ errorClass: 'NotFound' });
  });
});

describe('partnerLinks', () => {
  it('each code links to /solutions/<pack>?s=<code>, and the QR encodes exactly that URL', async () => {
    const { deps } = partnerWorld();
    await ensurePartnerSource(PARTNER_A, 'insurance', deps);
    const [link] = await partnerLinks(PARTNER_A, deps);
    expect(link.url).toBe('https://enterprise.colaberry.ai/solutions/insurance?s=pc0001');
    expect(link.qr_svg_data_uri.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(Buffer.from(link.qr_svg_data_uri.split(',')[1], 'base64').toString('utf8')).toContain('<svg');
    expect(link.qr_png_data_uri.startsWith('data:image/png;base64,')).toBe(true);
    expect(Buffer.from(link.qr_svg_data_uri.split(',')[1], 'base64').toString('utf8')).toBe(await qrSvgForUrl(link.url));
  });

  it('a partner with no codes has no links; another partner\'s codes never show', async () => {
    const { deps } = partnerWorld();
    await ensurePartnerSource(PARTNER_B, 'insurance', deps);
    expect(await partnerLinks(PARTNER_A, deps)).toEqual([]);
  });
});
