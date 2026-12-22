/** BE7.2: the Split the Work page. The copy, the live parts, the link carried to the forms, and the draft-first seed. */
import fs from 'fs';
import path from 'path';
import { parseLandingPageContent, type LandingPageContentShape } from '../../../schemas/landingPageContentSchema';
import { disallowedCtaHrefs, isAllowedCtaHref } from '../../marketing/landingPageCtaPolicy';
import { renderLandingPage } from '../../marketing/landingPageRenderer';
import { PAGE_ONLY_THEMES, themeForLandingPage } from '../../marketing/landingPageTheme';
import { siteSlugForBrand } from '../../marketing/landingPageSiteTag';
import profile from '../seedData/brand_profile.json';
import { brandPageContent, carryLink, mondayLine, resolveBrandPage, type PageContext } from '../landingPage';
import { LANDING_PAGE_COPY } from '../landingPageCopy';
import { checkPage, parsePageMode, seedLandingPage, type PageRow, type PageSeedRepo } from '../landingPageSeed';

const MONDAY = { event_id: 'm1', title: 'Get Your Mondays Back', starts_at: '2026-12-22T00:30:00.000Z', date_label: 'Monday, December 21', time_label: '6:30 PM CT', registration_url: null };
const VIDEO = 'https://www.linkedin.com/feed/update/urn:li:ugcPost:1/';
const ctx = (over: Partial<PageContext> = {}): PageContext => ({ monday: MONDAY, watchUrl: VIDEO, query: {}, ...over });
const html = (over: Partial<PageContext> = {}): string => renderLandingPage({
  content: resolveBrandPage(LANDING_PAGE_COPY, ctx(over)), brand: { name: 'Split the Work', default_theme_key: 'split-the-work' }, siteSlug: 'enterprise', pageUrl: 'https://x.co/split-the-work', cspNonce: 'n',
} as never).html;
const hrefs = (h: string): string[] => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

describe('the copy', () => {
  it('fits the builder and every button goes to a sign-up page', () => {
    expect(parseLandingPageContent(LANDING_PAGE_COPY).ok).toBe(true);
    expect(disallowedCtaHrefs(LANDING_PAGE_COPY)).toEqual([]);
  });
  it('uses the brand profile\'s own lines, and its images exist', () => {
    const text = JSON.stringify(LANDING_PAGE_COPY);
    expect(text).toContain(profile.positioning.one_line);
    for (const s of profile.positioning.method_steps) expect(text).toContain(s.text);
    for (const src of text.match(/\/brand\/split-the-work\/[a-z.]+/g) ?? []) expect(fs.existsSync(path.resolve(__dirname, '../../../../../frontend/public', `.${src}`))).toBe(true);
  });
  it('has no em dash, emoji, number claim or the word the brand never uses', () => {
    const text = JSON.stringify(LANDING_PAGE_COPY);
    expect(text).not.toMatch(/[\u2013\u2014]|\p{Extended_Pictographic}/u);
    expect(text).not.toMatch(/\bfree\b/i);
    expect(text).not.toMatch(/\d+\s*%|\$\d/);
  });
  it('keeps names and capitals on the rendered page', () => {
    const h = html();
    for (const s of ['Split the Work', 'I’m Ali, from Colaberry', 'our AI for 10 minutes', 'Learn to build this', 'Have us build it']) expect(h).toContain(s);
  });
});

describe('the live parts', () => {
  it('shows the next Monday session and the latest video', () => {
    expect(html()).toContain('Next session: Get Your Mondays Back, Monday, December 21 at 6:30 PM CT');
    expect(hrefs(html())).toContain(VIDEO);
  });
  it('with neither, says the date is being confirmed and draws no video link', () => {
    const h = html({ monday: null, watchUrl: null });
    expect(h).toContain(`Next session: ${mondayLine(null)}`);
    expect(h).not.toContain('class="watch"');
    expect(h).not.toContain('{{');
  });
  it('a part that cannot be read is left out, not the page', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = await brandPageContent(LANDING_PAGE_COPY, 'b', {}, { monday: async () => { throw new Error('down'); }, watchUrl: async () => VIDEO });
    expect(JSON.stringify(c)).toContain(mondayLine(null));
    expect(JSON.stringify(c)).toContain(VIDEO);
    expect(JSON.parse(err.mock.calls[0][0] as string).event).toBe('landing_page_part_missing');
    err.mockRestore();
  });
  it('a session title is text, never markup', () => {
    expect(html({ monday: { ...MONDAY, title: '<script>x</script> $& ' } })).not.toContain('<script>x');
  });
});

describe('the tracked link is carried to the forms', () => {
  it('both doors get the code and the UTM values', () => {
    const doors = hrefs(html({ query: { tl: 'AB2C', utm_source: 'linkedin', utm_campaign: 'split-the-work-2027w03' } })).filter((h) => /^\/(monday-build|demo-pilot)/.test(h));
    expect(doors.length).toBeGreaterThanOrEqual(3);
    for (const d of doors) {
      expect(Object.fromEntries(new URL(d, 'https://x.co').searchParams)).toEqual({ from: 'split-the-work', tl: 'AB2C', utm_source: 'linkedin', utm_campaign: 'split-the-work-2027w03' });
      expect(isAllowedCtaHref(d)).toBe(true);
    }
  });
  it.each([
    [{ tl: 'not a code' }, '/demo-pilot?from=split-the-work'], [{ tl: ['AB2C', 'CD2E'] }, '/demo-pilot?from=split-the-work'],
    [{ utm_source: 'x'.repeat(61), fbclid: 'y' }, '/demo-pilot?from=split-the-work'], [{ from: 'elsewhere' }, '/demo-pilot?from=split-the-work'],
  ])('%j -> %s', (query, out) => { expect(carryLink('/demo-pilot', query)).toBe(out); });
  it('leaves other addresses alone and the longest address fits what the form stores', () => {
    expect(carryLink(VIDEO, { tl: 'AB2C' })).toBe(VIDEO);
    const full = Object.fromEntries(['source', 'medium', 'campaign', 'content', 'term'].map((k) => [`utm_${k}`, 'x'.repeat(60)]));
    expect(`https://enterprise.colaberry.ai${carryLink('/monday-build', { tl: 'A'.repeat(32), ...full })}`.length).toBeLessThanOrEqual(500);
  });
});

describe('the look', () => {
  it('blue is the agent and amber is the person, as in every post', () => {
    const { agent, human } = profile.positioning.diagram_colors as unknown as { agent: string; human: string };
    expect(PAGE_ONLY_THEMES['split-the-work']['--accent'].toLowerCase()).toBe(agent.toLowerCase());
    expect(PAGE_ONLY_THEMES['split-the-work']['--accent-2'].toLowerCase()).toBe(human.toLowerCase());
    expect(themeForLandingPage('split-the-work').branded).toBe(true);
  });
  it('is recorded as the enterprise site', () => { expect(siteSlugForBrand('split-the-work')).toBe('enterprise'); });
});

describe('the seed', () => {
  const repo = (page: PageRow | null = null, themeKey: string | null = null) => {
    const s = { page, themeKey, writes: [] as string[] };
    const r: PageSeedRepo = {
      brand: async () => ({ id: 'b', tenantId: 't', themeKey: s.themeKey }), page: async () => s.page,
      create: async ({ content }) => { s.writes.push('create'); s.page = { id: 'p', status: 'draft', content }; return 'p'; },
      setStatus: async (_id, status) => { s.writes.push(status); s.page!.status = status; },
      setTheme: async (_b, k) => { s.writes.push('theme'); s.themeKey = k; },
    };
    return { s, r };
  };
  it('makes a draft once, and a second run writes nothing', async () => {
    const { s, r } = repo();
    expect(await seedLandingPage(r, 'draft')).toEqual({ mode: 'draft', page: 'created', status: 'draft', changed: true });
    expect(await seedLandingPage(r, 'draft')).toEqual({ mode: 'draft', page: 'exists', status: 'draft', changed: false });
    expect(s.writes).toEqual(['create', 'theme']);
  });
  it('dry writes nothing; publish and unpublish are separate and repeatable', async () => {
    const { s, r } = repo();
    await seedLandingPage(r, 'dry'); expect(s.writes).toEqual([]);
    await seedLandingPage(r, 'publish'); await seedLandingPage(r, 'publish');
    expect(s.writes).toEqual(['create', 'theme', 'published']);
    expect((await seedLandingPage(r, 'unpublish')).status).toBe('draft');
  });
  it('a plain rerun never takes a public page down, and never rewrites edited copy or a chosen theme', async () => {
    const edited: LandingPageContentShape = { ...LANDING_PAGE_COPY, title: 'Edited by Ali' };
    const { s, r } = repo({ id: 'p', status: 'published', content: edited }, 'enterprise');
    expect(await seedLandingPage(r, 'draft')).toMatchObject({ status: 'published', changed: false });
    expect(s.writes).toEqual([]);
  });
  it('refuses a page that could not be served, an unknown flag and two flags', () => {
    expect(() => checkPage({ sections: [] })).toThrow(/format/);
    expect(() => checkPage({ ...LANDING_PAGE_COPY, sections: [{ type: 'cta', headline: 'X', cta: { label: 'X', href: 'https://elsewhere.example/x' } }] })).toThrow(/sign-up page/);
    expect(() => parsePageMode(['--live'])).toThrow(/Unknown/);
    expect(() => parsePageMode(['--dry', '--publish'])).toThrow(/one of/);
    expect(parsePageMode([])).toBe('draft');
  });
});
