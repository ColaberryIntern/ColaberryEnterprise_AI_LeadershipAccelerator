/** BE7.2: which of the brand's posts brought a lead. The rules, with an in-memory store. Postgres is covered by brandAttribution.integration.test.ts. */
import { cameFromBrandPage, listBrandLeads, noteLeadContent, noteLeadContentSoon, viewLead } from '../contentAttribution';
import type { AttributionStore, Metadata, Visit } from '../contentAttributionStore';
import { heardFrom, linkCodeIn, mergeTouches, trackedSource, type BrandLink, type ContentTouch } from '../contentTouches';

const BRAND = { brandId: 'b-split', tenantId: 't-1' };
const link = (code: string, over: Partial<BrandLink> = {}): BrandLink =>
  ({ id: `l-${code}`, code, ...BRAND, kind: 'offer_post', ref: `item-${code}`, contentItemId: `item-${code}`, ...over });
const LINKS = [link('AAAA'), link('BBBB'), link('CCCC', { kind: 'youtube_description', ref: 'brief-1', contentItemId: null }), link('PPPP', { kind: 'profile', ref: 'profile', contentItemId: null })];
const at = (iso: string): Date => new Date(iso);
const NOW = at('2026-12-20T12:00:00Z');

function fakeStore(visits: Visit[] = []): AttributionStore & { rows: Map<string, Metadata>; merges: number } {
  const rows = new Map<string, Metadata>();
  const s = {
    rows, merges: 0,
    visits: async () => visits,
    links: async (codes: string[]) => LINKS.filter((l) => codes.includes(l.code)),
    engineBrand: async () => BRAND,
    merge: async (k: { leadId: number; brandId: string }, change: (m: Metadata) => Metadata) => {
      s.merges += 1;
      const key = `${k.leadId}:${k.brandId}`;
      rows.set(key, JSON.parse(JSON.stringify(change(rows.get(key) ?? {}))));
    },
    leads: async () => [...rows.entries()].map(([k, metadata]) => ({ leadId: Number(k.split(':')[0]), name: 'N', email: 'n@x.co', createdAt: NOW.toISOString(), metadata })),
    titles: async () => new Map([['item-AAAA', 'The five day wait'], ['item-BBBB', 'Monday build']]),
  };
  return s;
}
const visit = (code: string, time: string): Visit => ({ code, at: at(time) });
const note = (s: AttributionStore, input: Partial<Parameters<typeof noteLeadContent>[0]> = {}) => noteLeadContent({ leadId: 7, ...input }, s, () => NOW);
const attributionOf = (s: ReturnType<typeof fakeStore>) => s.rows.get('7:b-split')?.content_attribution as { first: ContentTouch | null; last: ContentTouch | null; via_profile: boolean };

describe('the link code in an address', () => {
  it.each([
    ['https://enterprise.colaberry.ai/split-the-work?tl=AB2C&utm_source=linkedin', 'AB2C'], ['/demo-pilot?from=split-the-work&tl=ABCD2345', 'ABCD2345'],
    ['/x?tl=abcd', null], ['/x?tl=AB1C', null], ['/x?tl=ABC', null], ['/x?html=ABCD', null], ['', null], [null, null], ['http://[bad', null],
  ])('%s -> %s', (url, code) => { expect(linkCodeIn(url)).toBe(code); });
});

describe('first and last content item', () => {
  it('two posts: the earlier is first, the later is last', async () => {
    const s = fakeStore([visit('BBBB', '2026-12-18T10:00:00Z'), visit('AAAA', '2026-12-16T10:00:00Z')]);
    await note(s);
    expect(attributionOf(s)).toMatchObject({ first: { content_item_id: 'item-AAAA', at: '2026-12-16T10:00:00.000Z' }, last: { content_item_id: 'item-BBBB' } });
  });

  it('one post seen twice is both first and last', async () => {
    const s = fakeStore([visit('AAAA', '2026-12-16T10:00:00Z'), visit('AAAA', '2026-12-19T10:00:00Z')]);
    await note(s);
    expect(attributionOf(s).first?.at).toBe('2026-12-16T10:00:00.000Z');
    expect(attributionOf(s).last?.at).toBe('2026-12-19T10:00:00.000Z');
  });

  it('the code on the form alone is enough, and page views found later move first back', async () => {
    const s = fakeStore();
    await note(s, { pageUrl: 'https://x.co/demo-pilot?from=split-the-work&tl=BBBB' });
    expect(attributionOf(s).first).toMatchObject({ content_item_id: 'item-BBBB', at: NOW.toISOString() });
    s.visits = async () => [visit('AAAA', '2026-12-16T10:00:00Z')];
    await note(s);
    expect(attributionOf(s).first?.content_item_id).toBe('item-AAAA');
    expect(attributionOf(s).last?.content_item_id).toBe('item-BBBB');
  });

  it('running it again changes nothing', async () => {
    const s = fakeStore([visit('AAAA', '2026-12-16T10:00:00Z'), visit('BBBB', '2026-12-18T10:00:00Z')]);
    await note(s);
    const once = JSON.stringify(s.rows.get('7:b-split'));
    await note(s); await note(s);
    expect(JSON.stringify(s.rows.get('7:b-split'))).toBe(once);
  });

  it('a post read after the sign-up does not take the credit, until they sign up again', async () => {
    const s = fakeStore([visit('AAAA', '2026-12-16T10:00:00Z')]);
    await note(s, { form: 'demo_pilot' });
    s.visits = async () => [visit('AAAA', '2026-12-16T10:00:00Z'), visit('BBBB', '2026-12-18T10:00:00Z'), visit('AAAA', '2026-12-19T10:00:00Z'), visit('BBBB', '2026-12-21T10:00:00Z')];
    await note(s);
    // Both reads before the form count, even found later; the one after it does not.
    expect(attributionOf(s).last).toMatchObject({ content_item_id: 'item-AAAA', at: '2026-12-19T10:00:00.000Z' });
    await noteLeadContent({ leadId: 7, form: 'monday_build' }, s, () => at('2026-12-22T00:00:00Z'));
    expect(attributionOf(s).last).toMatchObject({ content_item_id: 'item-BBBB', at: '2026-12-21T10:00:00.000Z' });
  });

  it('a stored time that cannot be read is dropped, not sorted as if it were real', () => {
    const bad = { at: 'nope', link_id: 'l', kind: 'offer_post', ref: 'r', content_item_id: 'r' } as ContentTouch;
    expect(mergeTouches({ first: bad, last: bad, via_profile: false }, [])).toEqual({ first: null, last: null, via_profile: false });
  });

  it('a video is credited by its brief until its post exists', async () => {
    const s = fakeStore([visit('CCCC', '2026-12-16T10:00:00Z')]);
    await note(s);
    expect(attributionOf(s).first).toMatchObject({ kind: 'youtube_description', ref: 'brief-1', content_item_id: null });
    expect((await listBrandLeads('b-split', 10, s))[0].tracked.first?.title).toBe('A video with no post yet');
  });
});

describe('direct or unknown is said, never guessed', () => {
  it('a lead from the page with no tracked visit, whatever its UTM values and its own answer say', async () => {
    const s = fakeStore();
    await note(s, { pageUrl: 'https://x.co/monday-build?from=split-the-work&utm_source=linkedin', heardFrom: 'linkedin', form: 'monday_build' });
    const [lead] = await listBrandLeads('b-split', 10, s);
    expect(lead.tracked).toEqual({ source: 'direct_or_unknown', label: 'direct or unknown', first: null, last: null });
    expect(lead.self_reported).toMatchObject({ answer: 'linkedin', form: 'monday_build' });
  });

  it('a code that is not a brand link is not a touch, and a lead who never met the brand gets no row', async () => {
    const s = fakeStore([visit('ZZZZ', '2026-12-16T10:00:00Z')]);
    expect(await note(s)).toEqual({ brands: [], touches: 0 });
    expect(s.merges).toBe(0);
  });

  it('the profile link is shown as the profile, not as a post', async () => {
    const s = fakeStore([visit('PPPP', '2026-12-16T10:00:00Z')]);
    await note(s);
    expect(attributionOf(s)).toEqual({ first: null, last: null, via_profile: true });
    expect(trackedSource(attributionOf(s))).toBe('profile');
  });
});

describe('what the person said stays beside what was tracked', () => {
  it('both are kept when they disagree', async () => {
    const s = fakeStore([visit('AAAA', '2026-12-16T10:00:00Z')]);
    await note(s, { pageUrl: '/demo-pilot?from=split-the-work', heardFrom: 'referral', form: 'demo_pilot' });
    const [lead] = await listBrandLeads('b-split', 10, s);
    expect(lead.tracked.first?.title).toBe('The five day wait');
    expect(lead.self_reported?.answer).toBe('referral');
  });

  it('a later run with no answer keeps the answer', async () => {
    const s = fakeStore();
    await note(s, { pageUrl: '/demo-pilot?from=split-the-work', heardFrom: 'youtube' });
    await note(s, { pageUrl: '/demo-pilot?from=split-the-work' });
    expect(s.rows.get('7:b-split')?.self_reported).toMatchObject({ answer: 'youtube' });
  });

  it.each([['LinkedIn'], [''], [undefined], [42], ['<script>']])('%p is no answer', (v) => { expect(heardFrom(v)).toBeNull(); });
  it.each([['/demo-pilot?from=split-the-work', true], ['/demo-pilot', false], ['/demo-pilot?from=other', false], [null, false], ['http://[bad', false]])('%s came from the page: %s', (u, yes) => {
    expect(cameFromBrandPage(u)).toBe(yes);
  });
});

describe('a failure never reaches the person signing up', () => {
  it('is logged with the lead id and no email', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = { ...fakeStore(), visits: async () => { throw Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }); } };
    await expect(noteLeadContentSoon({ leadId: 7, form: 'x' }, s)).resolves.toBeUndefined();
    expect(JSON.parse(err.mock.calls[0][0] as string)).toMatchObject({ event: 'lead_content_attribution_failed', error_class: 'SequelizeConnectionError', context: { lead_id: 7 } });
    err.mockRestore();
  });
});

it('a deleted post is named as deleted, and a lead with no metadata is direct or unknown', () => {
  const t: ContentTouch = { at: NOW.toISOString(), link_id: 'l', kind: 'offer_post', ref: 'gone', content_item_id: 'gone' };
  const row = { leadId: 1, name: '', email: '', createdAt: NOW.toISOString() };
  expect(viewLead({ ...row, metadata: { content_attribution: { first: t, last: t, via_profile: false } } }, new Map()).tracked.first?.title).toBe('A post that was deleted');
  expect(viewLead({ ...row, metadata: null }, new Map()).tracked.label).toBe('direct or unknown');
});

describe('BE7.4 BREAK: the end state does not depend on which run comes first', () => {
  // A post read after the sign-up (14:00, sign-up at 12:00) never takes the credit, whichever run sees it first.
  const views = () => [visit('AAAA', '2026-12-20T10:00:00Z'), visit('BBBB', '2026-12-20T14:00:00Z')];
  const FORM = { pageUrl: '/demo-pilot?from=split-the-work', form: 'demo_pilot' };

  it('visitor match first, then the form: the same row as form first, then the visitor match', async () => {
    const matchFirst = fakeStore(views());
    await note(matchFirst);
    await note(matchFirst, FORM);
    const formFirst = fakeStore(views());
    await note(formFirst, FORM);
    await note(formFirst);
    expect(attributionOf(matchFirst)).toEqual(attributionOf(formFirst));
    expect(attributionOf(formFirst)).toMatchObject({ first: { content_item_id: 'item-AAAA' }, last: { content_item_id: 'item-AAAA' } });
  });

  it('a credit cut at the sign-up comes back from the page views, so the earlier post is still last', async () => {
    const s = fakeStore([visit('AAAA', '2026-12-19T10:00:00Z'), visit('BBBB', '2026-12-20T09:00:00Z'), visit('AAAA', '2026-12-20T15:00:00Z')]);
    await note(s);
    await note(s, FORM);
    expect(attributionOf(s)).toMatchObject({ first: { content_item_id: 'item-AAAA', at: '2026-12-19T10:00:00.000Z' }, last: { content_item_id: 'item-BBBB' } });
  });
});

describe('BE7.4 grade note: two forms racing', () => {
  it('the sign-up time never moves backwards, so a form\'s own tracked link keeps its credit when an earlier-stamped form saves second', async () => {
    const s = fakeStore();
    const later = at('2026-12-20T12:00:05Z');
    await noteLeadContent({ leadId: 7, pageUrl: 'https://x.co/demo-pilot?from=split-the-work&tl=BBBB', form: 'demo_pilot' }, s, () => later);
    await noteLeadContent({ leadId: 7, pageUrl: '/monday-build?from=split-the-work', form: 'monday_build' }, s, () => NOW); // stamped earlier, saved second
    expect(s.rows.get('7:b-split')?.signed_up_at).toBe(later.toISOString());
    expect(attributionOf(s)).toMatchObject({ first: { content_item_id: 'item-BBBB' }, last: { content_item_id: 'item-BBBB' } });
  });
});
