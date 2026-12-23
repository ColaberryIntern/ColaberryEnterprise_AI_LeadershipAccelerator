import { HUBS, type Viewer } from '../hubs';
import { needsYouLinks, needsYouView, parseNeedsYouRows, needsYouSpoken, NEEDS_YOU_TOP, type NeedsYouApiRow } from '../needsYou';

// AN3.2: the Needs you view is the endpoint's rows joined to hubs.ts. Rows, links and badge positions all come from a
// tab's `needsYou`; these prove the join, the order, the empty states and the badge sums.

const owner: Viewer = { canSection: () => true, isFullAdmin: true, hasPortalAccount: true };
const holding = (...s: string[]): Viewer => ({ canSection: (x) => s.includes(x), isFullAdmin: false, hasPortalAccount: false });
const declared = HUBS.flatMap((h) => h.tabs.filter((t) => t.needsYou).map((t) => ({ hub: h, tab: t, ny: t.needsYou! })));
const row = (key: string, count: number | null): NeedsYouApiRow =>
  (count === null ? { key, count: null, unavailable: true, errorClass: 'TimeoutError' } : { key, count });
const allRows = (count: number | null) => declared.map((d) => row(d.ny.key, count));

describe('the registry side of Needs you', () => {
  it('declares the seven queues once each', () => {
    const keys = declared.map((d) => d.ny.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual(['admissions_approvals', 'content_queue', 'gov_waiting', 'lead_queue', 'maya_outbound',
      'placement_reviews', 'portfolio_reviews']);
  });

  it('a row links to its own queue when the tab names one, else to the tab', () => {
    const links = Object.fromEntries(needsYouLinks(owner).map((l) => [l.key, l.href]));
    expect(links.lead_queue).toBe('/admin/lead-queue');
    expect(links.admissions_approvals).toBe('/admin/admissions-ops/approvals');
    expect(links.placement_reviews).toBe('/admin/placement/queue');
  });

  it('a viewer gets only the rows of tabs they may open; a fallback tab still carries its row', () => {
    expect(needsYouLinks(holding('lead_queue')).map((l) => l.key)).toEqual(['lead_queue']);
    expect(needsYouLinks(holding('placement', 'career_review')).map((l) => l.key)).toEqual(['portfolio_reviews', 'placement_reviews']);
    expect(needsYouLinks(holding('campaigns'))).toEqual([]);
  });
});

describe('needsYouView', () => {
  it('lists counts above 0, biggest first, ties in registry order, unknown last', () => {
    const v = needsYouView([row('lead_queue', 3), row('maya_outbound', 12), row('content_queue', 0),
      row('placement_reviews', null), row('portfolio_reviews', 3)], owner)!;
    expect(v.items.map((i) => `${i.key}:${i.count}`)).toEqual(['maya_outbound:12', 'lead_queue:3', 'portfolio_reviews:3', 'placement_reviews:null']);
    expect(v.total).toBe(18);
    expect(v.allClear).toBe(false);
  });

  it('sums badges per hub, per hub/tab and per group from the same rows', () => {
    const v = needsYouView([row('maya_outbound', 2), row('content_queue', 5), row('lead_queue', 1), row('portfolio_reviews', 4)], owner)!;
    expect(v.byHub).toEqual({ communications: 7, revenue: 1, students: 4 });
    expect(v.byTab).toEqual({ 'communications/outbound': 2, 'communications/content-queue': 5, 'revenue/revenue': 1, 'students/portfolio': 4 });
    expect(v.byGroup).toEqual({ grow: 8, students: 4 });
  });

  it('all zero is "all clear": no items, total 0, no badges', () => {
    const v = needsYouView(allRows(0), owner)!;
    expect(v).toMatchObject({ items: [], total: 0, allClear: true, byHub: {}, byTab: {}, byGroup: {} });
  });

  it('unknown counts are listed but add to no badge and do not make "all clear"', () => {
    const v = needsYouView(allRows(null), owner)!;
    expect(v.items).toHaveLength(declared.length);
    expect(v.total).toBe(0);
    expect(v.allClear).toBe(false);
    expect(v.byHub).toEqual({});
  });

  it('is null (draw nothing) before the first load and for a viewer with no rows', () => {
    expect(needsYouView(null, owner)).toBeNull();
    expect(needsYouView([], owner)).toBeNull();
    expect(needsYouView([row('lead_queue', 4)], holding('campaigns'))).toBeNull();
  });

  it('drops a row the registry does not know, instead of drawing a link to nowhere', () => {
    const v = needsYouView([row('retired_queue', 9), row('lead_queue', 1)], owner)!;
    expect(v.items.map((i) => i.key)).toEqual(['lead_queue']);
    expect(v.total).toBe(1);
  });

  it('keeps every item (the group slices the top five), boundary at seven rows', () => {
    const v = needsYouView(declared.map((d, i) => row(d.ny.key, i + 1)), owner)!;
    expect(v.items).toHaveLength(7);
    expect(v.items.length - NEEDS_YOU_TOP).toBe(2);
  });

  it('is the same answer when computed twice from the same rows', () => {
    const rows = [row('lead_queue', 3), row('gov_waiting', 2)];
    expect(needsYouView(rows, owner)).toEqual(needsYouView(rows, owner));
  });
});

describe('parseNeedsYouRows', () => {
  it('keeps well formed rows and drops the rest', () => {
    expect(parseNeedsYouRows({ rows: [{ key: 'a', count: 2 }, { key: 'b', count: null, unavailable: true, errorClass: 'X' },
      { key: 'c', count: -1 }, { key: 'd', count: 1.5 }, { count: 3 }, null, 'x'] })).toEqual([
      { key: 'a', count: 2 }, { key: 'b', count: null, unavailable: true, errorClass: 'X' }]);
  });
  it('rejects a body without a rows array', () => {
    expect(parseNeedsYouRows(null)).toBeNull();
    expect(parseNeedsYouRows({})).toBeNull();
    expect(parseNeedsYouRows({ rows: 'no' })).toBeNull();
  });
});

it('speaks a badge as "N need you"', () => {
  expect(needsYouSpoken(12)).toBe('12 need you');
});
