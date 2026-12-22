jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));

import { sequelize } from '../../../config/database';
import { enrichPageFunnel, funnelDays, getPageFunnel } from '../pageFunnelService';

const query = sequelize.query as unknown as jest.Mock;
afterEach(() => query.mockReset());

describe('funnelDays: the route\'s window clamp, unchanged', () => {
  it.each([[undefined, 7], ['', 7], ['abc', 7], ['0', 7], ['-5', 1], ['1', 1], ['30', 30], ['90', 90], ['91', 90], ['12.9', 12]])('%p gives %i', (raw, days) => {
    expect(funnelDays(raw)).toBe(days);
  });
});

describe('enrichPageFunnel: the output the Funnel page has always received', () => {
  it('joins bookings by path and gives whole-number percentages', () => {
    const rows = [{ page_path: '/a', visitors: '200', pageviews: '260', scrolled_visitors: '100', clicked_visitors: '40', cta_click_visitors: '30', modal_open_visitors: '9', heartbeats: '500' }];
    expect(enrichPageFunnel(rows, [{ page_origin: '/a', bookings: '3' }, { page_origin: '/z', bookings: '9' }])).toEqual([{
      page_path: '/a', visitors: 200, pageviews: 260, scrolled: 100, scrolled_pct: 50, clicked: 40, clicked_pct: 20,
      cta_clicked: 30, cta_clicked_pct: 15, modal_opened: 9, modal_opened_pct: 5, booked: 3, booked_pct: 2, heartbeats: 500,
    }]);
  });

  it('a page with no bookings books 0, and zero visitors never divides by zero', () => {
    const [r] = enrichPageFunnel([{ page_path: '/b', visitors: 0, pageviews: 0, scrolled_visitors: 0, clicked_visitors: 0, cta_click_visitors: 0, modal_open_visitors: 0, heartbeats: 0 }], []);
    expect(r).toMatchObject({ booked: 0, booked_pct: 0, scrolled_pct: 0 });
  });
});

describe('getPageFunnel', () => {
  it('binds the window as a parameter in both queries, never splicing it into the SQL', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await getPageFunnel(30);
    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql, opts] of query.mock.calls) {
      expect(sql).toContain('make_interval(days => :days)');
      expect(sql).not.toContain('30 days');
      expect(opts.replacements).toEqual({ days: 30 });
    }
  });
});
