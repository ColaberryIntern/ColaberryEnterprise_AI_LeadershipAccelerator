import express from 'express';
import request from 'supertest';
import CaseStudy from '../../models/CaseStudy';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { PublishedCaseStudyRecord } from '../../services/caseStudy/caseStudyPublicStore';
import type { OpenHouseEventInfo } from '../../services/openHouseEventService';
import { listCardStories, MAX_CARD_STORIES } from '../../services/synapseConnect/cardStories';
import { buildVCard, escapeVCard, parseVCardAddress, vcardConfigFromEnv } from '../../services/synapseConnect/cardVCard';
import QRCode from 'qrcode';
import { QR_OPTIONS } from '../../services/synapseConnect/leadSourceService';
import { ALI_PUBLIC_BASE, PHONE_QR_CODE, SHARE_QR_CODE, createAliPublicRouter, type AliPublicDeps } from '../aliPublicRoutes';

/**
 * SC2.1a: the card's live content. Stories come only through the public case-study path (published, approved,
 * Enterprise surface), never an outside import, always consent-resolved. The Open House line never carries is_free or
 * price_label and degrades to nothing. The vCard is a valid 3.0 card built from the card identity plus config.
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

interface Over {
  slug?: string; surfaceKey?: string; publicationStatus?: string; caseStudyStatus?: string; hasApprovedSnapshot?: boolean;
  archived?: boolean; industry?: string | null; publishedAt?: string; identity?: Record<string, unknown>;
}
function rec(o: Over = {}): PublishedCaseStudyRecord {
  const slug = o.slug ?? 'story-a';
  return {
    candidate: {
      slug, surfaceKey: o.surfaceKey ?? 'enterprise', caseStudyStatus: o.caseStudyStatus ?? 'published', archived: o.archived ?? false,
      publicationStatus: o.publicationStatus ?? 'published', hasApprovedSnapshot: o.hasApprovedSnapshot ?? true,
      industry: o.industry === undefined ? 'construction' : o.industry, departments: [], primaryCapability: null, capabilities: [], stack: [],
      programKey: null, builtBy: null, deliverables: [], projectStatus: null, verificationClass: 'verified', verificationMethod: 'repo',
      repoVisibilities: [], featured: false, featuredRank: null, publishedAt: o.publishedAt ?? '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
    },
    content: {
      identity: { title: `Title ${slug}`, standfirst: `Standfirst ${slug}`, ...(o.identity ?? {}) },
      taxonomy: { industry: o.industry === undefined ? 'construction' : o.industry },
    },
    publication: { featured: false, publishedAt: o.publishedAt ?? '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', titleOverride: null, summaryOverride: null },
  } as unknown as PublishedCaseStudyRecord;
}

const OPEN_HOUSE: OpenHouseEventInfo = {
  announced: true, event_id: 'e1', name: 'AI Architect Open House', starts_at: '2027-01-12T00:00:00Z', date_label: 'Mon, Jan 11, 2027',
  time_label: '6:00 PM CT', is_online: true, is_free: true, format_label: 'Live online event', price_label: 'No card needed', rsvp_url: 'https://www.eventbrite.com/e/1',
};

function appWith(deps: AliPublicDeps = {}, enabled = true) {
  const app = express();
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ vcard: { cardUrl: 'https://enterprise.colaberry.ai/ali' }, ...deps }) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return app;
}
const storiesDeps = (records: PublishedCaseStudyRecord[], outside: string[] = []) => ({
  loadPublished: jest.fn(async () => records), outsideSlugs: jest.fn(async () => new Set(outside)),
});

describe('GET /api/ali/stories', () => {
  it('returns only published, approved, unarchived Enterprise stories', async () => {
    const deps = storiesDeps([
      rec({ slug: 'ok' }),
      rec({ slug: 'private-draft', publicationStatus: 'draft' }),
      rec({ slug: 'unpublished', publicationStatus: 'unpublished' }),
      rec({ slug: 'unapproved', hasApprovedSnapshot: false }),
      rec({ slug: 'case-draft', caseStudyStatus: 'draft' }),
      rec({ slug: 'archived', archived: true }),
      rec({ slug: 'training-only', surfaceKey: 'training' }),
    ]);
    const res = await request(appWith({ stories: deps })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.status).toBe(200);
    expect(res.body.stories.map((s: { slug: string }) => s.slug)).toEqual(['ok']);
    expect(deps.loadPublished).toHaveBeenCalledWith('enterprise');
    expect(res.body.stories[0]).toEqual({
      slug: 'ok', title: 'Title ok', standfirst: 'Standfirst ok', organization_label: null, industry: 'construction',
      url: 'https://enterprise.colaberry.ai/stories/ok',
    });
  });

  it('never returns an outside import, even a published one', async () => {
    const deps = storiesDeps([rec({ slug: 'ours' }), rec({ slug: 'their-claims' })], ['their-claims']);
    const res = await request(appWith({ stories: deps })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.body.stories.map((s: { slug: string }) => s.slug)).toEqual(['ours']);
    expect(deps.outsideSlugs).toHaveBeenCalledWith(['ours', 'their-claims']);
  });

  it('the default outside check asks the database for exactly the outside source types', async () => {
    const findAll = jest.spyOn(CaseStudy, 'findAll').mockResolvedValue([{ slug: 'b' }] as unknown as CaseStudy[]);
    const out = await listCardStories(null, { loadPublished: async () => [rec({ slug: 'a' }), rec({ slug: 'b' })] });
    expect(out.map((s) => s.slug)).toEqual(['a']);
    expect(findAll).toHaveBeenCalledWith({ where: { slug: ['a', 'b'], source_type: ['external_document', 'external_drive'] }, attributes: ['slug'] });
    findAll.mockRestore();
  });

  it('organization names follow consent: anonymized shows its descriptor, named without consent shows nothing', async () => {
    const deps = storiesDeps([
      rec({ slug: 'anon', publishedAt: '2026-11-03T00:00:00Z', identity: { organizationDisplayName: 'A regional builder', organizationIdentityMode: 'anonymized' } }),
      rec({ slug: 'named-no', publishedAt: '2026-11-02T00:00:00Z', identity: { organizationDisplayName: 'Acme Corp', organizationIdentityMode: 'named', organizationNamingConsent: false } }),
      rec({ slug: 'named-yes', publishedAt: '2026-11-01T00:00:00Z', identity: { organizationDisplayName: 'Acme Corp', organizationIdentityMode: 'named', organizationNamingConsent: true } }),
    ]);
    const res = await request(appWith({ stories: deps })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.body.stories.map((s: { organization_label: string | null }) => s.organization_label)).toEqual(['A regional builder', null, 'Acme Corp']);
    expect(JSON.stringify(res.body.stories[1])).not.toContain('Acme');
  });

  it(`newest first, at most ${MAX_CARD_STORIES}`, async () => {
    const records = Array.from({ length: 9 }, (_, i) => rec({ slug: `s${i}`, publishedAt: `2026-10-0${i + 1}T00:00:00Z` }));
    const res = await request(appWith({ stories: storiesDeps(records) })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.body.stories.map((s: { slug: string }) => s.slug)).toEqual(['s8', 's7', 's6', 's5', 's4', 's3']);
  });

  it('filters by industry (case ignored) and rejects a malformed one with 400', async () => {
    const deps = storiesDeps([rec({ slug: 'build', industry: 'construction' }), rec({ slug: 'care', industry: 'healthcare' })]);
    const app = appWith({ stories: deps });
    const res = await request(app).get(`${ALI_PUBLIC_BASE}/stories?industry=Healthcare`);
    expect(res.body.stories.map((s: { slug: string }) => s.slug)).toEqual(['care']);
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/stories?industry=<script>`)).status).toBe(400);
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/stories?surface=training`)).status).toBe(400);
  });

  it('nothing published: an empty list (the panel hides its list)', async () => {
    const res = await request(appWith({ stories: storiesDeps([]) })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ stories: [] });
  });

  it('a read failure is a generic 500 that leaks nothing, logged with its class', async () => {
    const deps = { loadPublished: async () => { throw Object.assign(new Error('relation "case_study_publications" does not exist'), { name: 'SequelizeDatabaseError' }); } };
    const res = await request(appWith({ stories: deps })).get(`${ALI_PUBLIC_BASE}/stories`);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Stories could not load. Try again.' });
    const fail = lines().find((l) => l.event === 'synapse_connect_stories_failed');
    expect(fail).toMatchObject({ outcome: 'failure', error_class: 'SequelizeDatabaseError' });
    expect(fail.correlation_id).toBe(res.headers['x-correlation-id']);
  });
});

describe('GET /api/ali/open-house', () => {
  it('returns only the date, time and format: never is_free, price_label, the RSVP link or the word "free"', async () => {
    const res = await request(appWith({ openHouse: { load: async () => OPEN_HOUSE } })).get(`${ALI_PUBLIC_BASE}/open-house`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ open_house: { date_label: 'Mon, Jan 11, 2027', time_label: '6:00 PM CT', format_label: 'Live online event' } });
    const raw = JSON.stringify(res.body);
    for (const banned of ['is_free', 'price_label', 'rsvp', 'eventbrite', 'No card needed']) expect(raw).not.toContain(banned);
    expect(raw).not.toMatch(/\bfree\b/i);
  });

  it('no Open House scheduled: null, so the panel shows no date line', async () => {
    const res = await request(appWith({ openHouse: { load: async () => ({ announced: false }) } })).get(`${ALI_PUBLIC_BASE}/open-house`);
    expect(res.body).toEqual({ open_house: null });
  });

  it('an event that is not announced is treated as none, even with labels', async () => {
    const res = await request(appWith({ openHouse: { load: async () => ({ ...OPEN_HOUSE, announced: false }) } })).get(`${ALI_PUBLIC_BASE}/open-house`);
    expect(res.body).toEqual({ open_house: null });
  });

  it('an announced event missing its labels is treated as none', async () => {
    const res = await request(appWith({ openHouse: { load: async () => ({ announced: true, date_label: 'Mon' }) } })).get(`${ALI_PUBLIC_BASE}/open-house`);
    expect(res.body).toEqual({ open_house: null });
  });

  it('CCPP erroring: still 200 with null, logged as a partial outcome', async () => {
    const res = await request(appWith({ openHouse: { load: async () => { throw Object.assign(new Error('Login failed'), { name: 'ConnectionError' }); } } })).get(`${ALI_PUBLIC_BASE}/open-house`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ open_house: null });
    expect(lines().find((l) => l.event === 'synapse_connect_open_house_unavailable')).toMatchObject({ outcome: 'partial', error_class: 'ConnectionError' });
  });

  it('a response that breaks its own contract is a generic 500, never a hung request', async () => {
    const bad = { ...OPEN_HOUSE, date_label: 42 as unknown as string };
    const res = await request(appWith({ openHouse: { load: async () => bad } })).get(`${ALI_PUBLIC_BASE}/open-house`).timeout(4000);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'The Open House date could not load.' });
    expect(lines().find((l) => l.event === 'synapse_connect_open_house_failed')).toMatchObject({ outcome: 'failure' });
  });

  it('CCPP hanging: gives up at the timeout and returns null', async () => {
    const res = await request(appWith({ openHouse: { load: () => new Promise(() => undefined), timeoutMs: 20 } })).get(`${ALI_PUBLIC_BASE}/open-house`).timeout(3000);
    expect(res.body).toEqual({ open_house: null });
    expect(lines().find((l) => l.event === 'synapse_connect_open_house_unavailable')).toMatchObject({ error_class: 'TimeoutError' });
  });
});

describe('GET /api/ali/vcard', () => {
  it('is a downloadable vCard 3.0 with the card identity, CRLF line endings, and no contact details while unset', async () => {
    const res = await request(appWith()).get(`${ALI_PUBLIC_BASE}/vcard`).buffer(true).parse((r, cb) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => cb(null, d)); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/vcard; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="Ali-Muwwakkil.vcf"');
    const body = res.body as string;
    expect(body.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n')).toBe(true);
    expect(body.endsWith('END:VCARD\r\n')).toBe(true);
    expect(body.split('\r\n').filter(Boolean)).toEqual(expect.arrayContaining([
      'N:Muwwakkil;Ali;;;', 'FN:Ali Muwwakkil', 'ORG:Colaberry', 'TITLE:Managing Director and Forward Deployed Engineer',
      'URL;TYPE=LinkedIn:https://www.linkedin.com/in/ali-muwwakkil-6278992b/', 'URL;TYPE=Card:https://enterprise.colaberry.ai/ali',
    ]));
    expect(body).not.toMatch(/[^\r]\n/);
    expect(body).not.toContain('EMAIL');
    expect(body).not.toContain('TEL');
    expect(body).not.toContain('ADR');
  });

  it('adds email and phone from config, escapes values, and is the same bytes every time', () => {
    const cfg = vcardConfigFromEnv({ PUBLIC_APP_URL: 'https://example.test/', SYNAPSE_CONNECT_VCARD_EMAIL: 'card@example.test', SYNAPSE_CONNECT_VCARD_PHONE: '+1 (214) 555-0100' });
    expect(cfg).toEqual({ cardUrl: 'https://example.test/ali', email: 'card@example.test', phone: '+1 (214) 555-0100' });
    const card = buildVCard(cfg);
    expect(card).toContain('\r\nEMAIL;TYPE=INTERNET,WORK:card@example.test\r\n');
    expect(card).toContain('\r\nTEL;TYPE=WORK,VOICE:+1 (214) 555-0100\r\n');
    expect(buildVCard(cfg)).toBe(card);
    expect(escapeVCard('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    expect(card).toContain('NOTE:I build AI systems. I teach people how to build them. I speak about how they are changing the way we work.');
  });

  it('a malformed email or phone in config is left out rather than written into the card', () => {
    const cfg = vcardConfigFromEnv({ SYNAPSE_CONNECT_VCARD_EMAIL: 'not an email', SYNAPSE_CONNECT_VCARD_PHONE: 'call me;X-EVIL:1' });
    expect(cfg).toEqual({ cardUrl: 'https://enterprise.colaberry.ai/ali' });
  });

  it('adds a work address from config, defaulting the country to USA', () => {
    const cfg = vcardConfigFromEnv({ SYNAPSE_CONNECT_VCARD_ADDRESS: ' 100 Example St #2 | Springfield | TX | 75000 ' });
    expect(cfg.address).toEqual({ street: '100 Example St #2', city: 'Springfield', region: 'TX', postal: '75000', country: 'USA' });
    expect(buildVCard(cfg)).toContain('\r\nADR;TYPE=WORK:;;100 Example St #2;Springfield;TX;75000;USA\r\n');
    expect(parseVCardAddress('1 Main St|Toronto|ON|M5V 2T6|Canada')?.country).toBe('Canada');
  });

  it.each([
    ['too few parts', '100 Example St|Springfield|TX'],
    ['too many parts', 'a|b|c|d|e|f'],
    ['an empty part', '100 Example St||TX|75000'],
    ['a line-injection attempt', '100 Example St|Springfield|TX|75000\nX-EVIL:1'],
    ['a vCard separator', '100 Example St;X|Springfield|TX|75000'],
  ])('an address with %s is left out', (_label, raw) => {
    expect(vcardConfigFromEnv({ SYNAPSE_CONNECT_VCARD_ADDRESS: raw }).address).toBeUndefined();
    expect(buildVCard(vcardConfigFromEnv({ SYNAPSE_CONNECT_VCARD_ADDRESS: raw }))).not.toContain('ADR');
  });
});

describe('GET /api/ali/qr', () => {
  it('is an SVG QR that encodes the card link with the phone code and nothing else', async () => {
    const res = await request(appWith()).get(`${ALI_PUBLIC_BASE}/qr`).buffer(true).parse((r, cb) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => cb(null, d)); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.body).toBe(await QRCode.toString('https://enterprise.colaberry.ai/ali?s=phone', QR_OPTIONS));
    expect(PHONE_QR_CODE).toBe('phone');
  });

  it('is the same bytes every time', async () => {
    const a = await request(appWith()).get(`${ALI_PUBLIC_BASE}/qr`).buffer(true).parse((r, cb) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => cb(null, d)); });
    const b = await request(appWith()).get(`${ALI_PUBLIC_BASE}/qr`).buffer(true).parse((r, cb) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => cb(null, d)); });
    expect(a.body).toBe(b.body);
  });

  it('?for=share encodes the share code instead, so a shared card is told apart from the phone QR', async () => {
    const res = await request(appWith()).get(`${ALI_PUBLIC_BASE}/qr?for=share`).buffer(true).parse((r, cb) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => cb(null, d)); });
    expect(res.status).toBe(200);
    expect(SHARE_QR_CODE).toBe('share');
    expect(res.body).toBe(await QRCode.toString('https://enterprise.colaberry.ai/ali?s=share', QR_OPTIONS));
    expect(res.body).not.toBe(await QRCode.toString('https://enterprise.colaberry.ai/ali?s=phone', QR_OPTIONS));
    expect(lines().find((l) => l.event === 'synapse_connect_qr_served')?.context).toEqual({ for: 'share' });
  });

  it.each(['?for=phone', '?for=', '?for=share&x=1', '?s=share'])('refuses any other query (%s) with 400', async (q) => {
    const res = await request(appWith()).get(`${ALI_PUBLIC_BASE}/qr${q}`);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid QR link.' });
  });
});

describe('flag off', () => {
  it.each(['vcard', 'stories', 'open-house', 'qr'])('/api/ali/%s answers 404', async (p) => {
    const res = await request(appWith({ stories: storiesDeps([rec()]), openHouse: { load: async () => OPEN_HOUSE } }, false)).get(`${ALI_PUBLIC_BASE}/${p}`);
    expect(res.status).toBe(404);
  });
});
