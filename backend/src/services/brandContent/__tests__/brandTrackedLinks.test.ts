/**
 * BE7.1 (BCE-25, BCE-27): the brand's tracked links and where they may sit. Pure rules and the mint on an in-memory
 * store; the real table, the derived primary key and the click counter are proven in brandTrackedLinks.integration.
 */
import { checkContent, type BrandGovernanceRules } from '../../content/brandGovernance';
import { buildSeedPlan } from '../brandContentSeedPlan';
import { isoWeek, offerPostUtm, profileUtm, youtubeUtm } from '../brandUtm';
import { findLinks, linkOverrideCovers, linkPlacementRefusal } from '../linkPlacement';
import { brandLandingUrl, destinationFor, linkIdFor, mintOfferLink, mintProfileLink, mintTrackedLink, mintVideoLinks, TrackedLinkError, type LinkStore, type NewLink } from '../trackedLinks';

const BRAND = 'b0000000-0000-4000-8000-000000000001';
const TENANT = 't0000000-0000-4000-8000-000000000001';
const ITEM = '8f3a2c11-0000-4000-8000-000000000001';
const SLOT = { local_date: '2027-01-19', slot_key: 'pm', pillar: 'proof_offer', format: 'text' };
const URL1 = 'https://enterprise.colaberry.ai/r/ABCD2345';

function memory(over: Partial<LinkStore> = {}) {
  const rows = new Map<string, NewLink & { clicks: number; published: Date | null; archived?: boolean }>();
  const store: LinkStore = {
    hosts: async () => new Set(['enterprise.colaberry.ai', 'training.colaberry.com']),
    get: async (id) => { const r = rows.get(id); return r ? { id, short_code: r.shortCode, destination_url: r.destination, click_count: r.clicks, published_at: r.published } : null; },
    codeTaken: async (c) => [...rows.values()].some((r) => r.shortCode === c),
    create: async (r) => { if (rows.has(r.id)) return false; rows.set(r.id, { ...r, clicks: 0, published: null }); return true; },
    retarget: async (id, d) => { const r = rows.get(id)!; if (r.clicks > 0 || r.published) return false; r.destination = d; return true; },
    retire: async (id) => { rows.get(id)!.archived = true; },
    ...over,
  };
  return { rows, store };
}
const offer = (store: LinkStore, itemId = ITEM, destination = brandLandingUrl()) => mintOfferLink({ tenantId: TENANT, brandId: BRAND, itemId, slot: SLOT, destination }, store);

describe('UTM values (the kit\'s scheme)', () => {
  it('names the network, placement, week, slot and content item', () => {
    expect(offerPostUtm({ itemId: ITEM, localDate: '2027-01-19', slotKey: 'pm', pillar: 'proof_offer', format: 'multi_image' })).toEqual({
      utm_source: 'linkedin', utm_medium: 'organic_personal', utm_campaign: 'split-the-work-2027w03', utm_content: 'tue-pm_proof_offer_multi_image', utm_term: 'ci_8f3a2c',
    });
    const v = { briefId: ITEM, localDate: '2027-01-21', seriesKey: 'this-week-in-ai' };
    expect(youtubeUtm(v, 'youtube_description')).toEqual({ utm_source: 'youtube', utm_medium: 'video_description', utm_campaign: 'split-the-work-2027w03', utm_content: 'this-week-in-ai_2027-01-21', utm_term: 'vb_8f3a2c' });
    expect(youtubeUtm(v, 'youtube_pinned').utm_medium).toBe('pinned_comment');
    expect(profileUtm()).toEqual({ utm_source: 'linkedin', utm_medium: 'profile', utm_campaign: 'split-the-work', utm_content: 'profile' });
  });

  it('the ISO week belongs to the year of its Thursday', () => {
    expect([isoWeek('2026-12-28'), isoWeek('2027-01-03'), isoWeek('2027-01-04'), isoWeek('2024-12-30'), isoWeek('2021-01-01')])
      .toEqual(['2026w53', '2026w53', '2027w01', '2025w01', '2020w53']);
  });
});

describe('minting', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('twice gives the same link; another post gets its own', async () => {
    const { rows, store } = memory();
    const first = await offer(store);
    const again = await offer(store);
    expect(first.reused).toBe(false);
    expect(again).toEqual({ ...first, reused: true });
    expect(first.url).toMatch(/^https:\/\/enterprise\.colaberry\.ai\/r\/[2-9A-HJKMNP-Z]{8}$/);
    const other = await offer(store, '9f3a2c11-0000-4000-8000-000000000002');
    expect(other.url).not.toBe(first.url);
    expect(rows.size).toBe(2);
  });

  it('a mint that loses the race returns the winner\'s link', async () => {
    const { rows, store } = memory();
    const id = linkIdFor(BRAND, 'offer_post', ITEM);
    const create = store.create;
    store.create = async (r) => { if (!rows.has(id)) await create({ ...r, shortCode: 'WNNR2345' }); return create(r); };
    expect(await offer(store)).toMatchObject({ id, url: 'https://enterprise.colaberry.ai/r/WNNR2345', reused: true });
    expect(rows.size).toBe(1);
  });

  it('a short code lost to another link is tried again, and gives up after three', async () => {
    const { store } = memory();
    const create = store.create;
    let n = 0;
    store.create = async (r) => { n += 1; return n === 1 ? false : create(r); };
    expect((await offer(store)).reused).toBe(false);
    const stuck = memory({ create: async () => false });
    await expect(offer(stuck.store)).rejects.toBeInstanceOf(TrackedLinkError);
  });

  it('a video gets two links, the profile one, all different and all to the landing page', async () => {
    const { rows, store } = memory();
    const v = { tenantId: TENANT, brandId: BRAND, briefId: ITEM, localDate: '2027-01-19', seriesKey: 'the_split' };
    const links = await mintVideoLinks(v, store);
    expect(links.description).not.toBe(links.pinned);
    expect(await mintVideoLinks(v, store)).toEqual(links);
    const profile = await mintProfileLink({ tenantId: TENANT, brandId: BRAND }, store);
    expect((await mintProfileLink({ tenantId: TENANT, brandId: BRAND }, store)).url).toBe(profile.url);
    expect([...rows.values()].map((r) => [r.kind, r.destination])).toEqual([
      ['youtube_description', 'https://enterprise.colaberry.ai/split-the-work'], ['youtube_pinned', 'https://enterprise.colaberry.ai/split-the-work'], ['profile', 'https://enterprise.colaberry.ai/split-the-work'],
    ]);
  });

  it('an unclicked link can be pointed elsewhere; a clicked one is kept as it was', async () => {
    const { rows, store } = memory();
    const first = await offer(store);
    expect((await offer(store, ITEM, 'https://training.colaberry.com/monday'))).toMatchObject({ url: first.url, destination: 'https://training.colaberry.com/monday' });
    rows.get(first.id)!.clicks = 1;
    expect((await offer(store)).destination).toBe('https://training.colaberry.com/monday');
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('refuses a destination that is not one of ours, and an empty allowlist', async () => {
    const { rows, store } = memory();
    const go = (destination: string, s = store) => mintTrackedLink({ tenantId: TENANT, brandId: BRAND, kind: 'offer_post', ref: 'x', destination, utm: profileUtm() }, s);
    await expect(go('https://evil.test/x')).rejects.toThrow(/HOST_NOT_ALLOWED/);
    await expect(go('')).rejects.toThrow(/EMPTY/);
    await expect(go(brandLandingUrl(), memory({ hosts: async () => new Set() }).store)).rejects.toThrow(/ALLOWLIST_EMPTY/);
    expect(rows.size).toBe(0);
  });

  it('the program\'s destination wins; without one, the landing page', () => {
    const ctas = { learner: { destination: 'https://training.colaberry.com/monday' }, business: { destination: null } };
    expect(destinationFor({ ctas }, 'learner')).toBe('https://training.colaberry.com/monday');
    for (const a of ['business', 'none', null]) expect(destinationFor({ ctas }, a)).toBe('https://enterprise.colaberry.ai/split-the-work');
    expect(destinationFor({}, 'learner')).toBe('https://enterprise.colaberry.ai/split-the-work');
  });
});

describe('link placement', () => {
  const plain = { hasOffer: false, draft: {} };
  const offerMeta = { hasOffer: true, draft: { link: { tracked_link_id: 'l', url: URL1 } } };

  it('finds every kind of link LinkedIn makes clickable, and not ordinary text', () => {
    expect(findLinks(`See ${URL1}. Or www.colaberry.ai, colaberry.ai/pilot and enterprise.colaberry.ai!`)).toEqual([URL1, 'www.colaberry.ai', 'colaberry.ai/pilot', 'enterprise.colaberry.ai']);
    expect(findLinks('Node.js and/or monday.com, e.g. 3.5 hours, v1.2/3, mail me@sub.example.com. $1.50/day')).toEqual([]);
    expect(findLinks(null)).toEqual([]);
    // One-letter domains, and a dash typed straight before the link.
    expect(findLinks('x.com/ali t.co/abc, a.co/d/1 -https://colaberry.com')).toEqual(['x.com/ali', 't.co/abc', 'a.co/d/1', 'https://colaberry.com']);
    expect(findLinks('Built with Node.js/Express, Vue.js/Nuxt and ASP.NET/C#.')).toEqual([]);
    expect(findLinks('colaberry.ai?x=1 colaberry.ai:443/x colaberry.ai#pilot')).toEqual(['colaberry.ai?x=1', 'colaberry.ai:443/x', 'colaberry.ai#pilot']);
    expect(findLinks('It works.Right?) Edit config.prod.json and report.final.pdf.')).toEqual([]);
    expect(findLinks('enterprise.colaberry.ai/report.pdf')).toEqual(['enterprise.colaberry.ai/report.pdf']);
    expect(findLinks('docs.js.org/x and asp.net/learn')).toEqual(['docs.js.org/x', 'asp.net/learn']);
  });

  it('a post that is not an offer fails with any link', () => {
    for (const link of [URL1, 'colaberry.ai/pilot', 'www.colaberry.ai']) expect(linkPlacementRefusal(`The build took an hour. ${link}`, plain)).toContain(`Remove ${link}`);
    expect(linkPlacementRefusal('The full build is on my channel, link on my profile.', plain)).toBeNull();
  });

  it('an offer post carries its own link, once, last', () => {
    expect(linkPlacementRefusal(`Start with our AI interview.\n\n${URL1}`, offerMeta)).toBeNull();
    expect(linkPlacementRefusal(`Start with our AI interview.\n${URL1}\n\n#AIagents #Ops`, offerMeta)).toBeNull();
    expect(linkPlacementRefusal(`Go to ${URL1} and then tell me what you think.`, offerMeta)).toMatch(/last line/);
    expect(linkPlacementRefusal(`Book it.\n${URL1}\n${URL1}`, offerMeta)).toMatch(/has 2/);
    expect(linkPlacementRefusal('Book it.\nhttps://colaberry.ai/pilot', offerMeta)).toContain(`its own tracked link, ${URL1}`);
    expect(linkPlacementRefusal('Book it.', offerMeta)).toBeNull(); // Ali may take the link out
  });

  it('an accented hashtag may follow the link; words may not', () => {
    const meta = { hasOffer: true, draft: {} };
    expect(linkPlacementRefusal('Text\n\nhttps://a.example.com/r/1\n#café #IA', meta)).toBeNull();
    expect(linkPlacementRefusal('Text https://a.example.com/r/1 café', meta)).toMatch(/goes at the end/);
  });

  it('the override allows exactly the links it names', () => {
    const body = `The build took an hour. ${URL1}`;
    const meta = { ...plain, link_override: { links: [URL1] } };
    expect(linkPlacementRefusal(body, meta)).toBeNull();
    expect(linkPlacementRefusal(`${body} https://other.example/x`, meta)).not.toBeNull();
    expect(linkOverrideCovers('No link here.', meta)).toBe(false);
    expect(linkOverrideCovers(body, { link_override: { links: 'all' } })).toBe(false);
  });

  it('a post the engine did not draft is left to the brand\'s link policy', () => {
    expect(linkPlacementRefusal(URL1, {})).toBeNull();
    expect(linkPlacementRefusal(URL1, null)).toBeNull();
  });

  it('the brand link policy honors the override, and the override waives nothing else', () => {
    const rules = { version: 1, ...buildSeedPlan().rules } as BrandGovernanceRules;
    const check = (body: string, linkOverride: boolean) => checkContent({ body, disclosure: '', links: [URL1], isPaid: false, aiGenerated: false, hasOffer: false, linkOverride, kinds: [] } as never, rules).violations.filter((v) => v.severity === 'block').map((v) => v.ruleId);
    expect(check(`Look. ${URL1}`, false)).toEqual(['link-offer-posts-only']);
    expect(check(`Look. ${URL1}`, true)).toEqual([]);
    expect(check(`Look, it is free. ${URL1}`, true)).not.toEqual([]);
  });
});
