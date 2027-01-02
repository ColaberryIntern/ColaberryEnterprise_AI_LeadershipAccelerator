import { renderPicksEmail, renderConfirmPage, renderDonePage, renderErrorPage } from '../datePicksEmail';
import type { WeekPicks } from '../datePicksService';
import type { DateOption } from '../datePicksLogic';

const o: DateOption = { id: 'o1', windowId: '2027-01-09-1', band: 'weekend', date: '2027-01-09', start: '19:15', title: 'Movie <script>alert(1)</script>', kind: 'movie', venue: 'B&B Theatres Wylie 12', url: 'https://example.com/show?a=1&b=2', costUsd: 40, why: 'You "both" like comedies.' };
const week: WeekPicks = { week: '2027-01-04', windows: [], options: [o, { ...o, id: 'o2', title: 'Ice cream', kind: 'treat', costUsd: 0 }], model: 'm', dropped: {}, generatedAt: 'x' };

describe('renderPicksEmail', () => {
  const { subject, html } = renderPicksEmail(week, (option, vote) => `https://site/vote?o=${option}&v=${vote}`);

  it('names the week in the subject and has three vote links per option', () => {
    expect(subject).toBe('Date Night Picks: week of Mon, Jan 4');
    for (const id of ['o1', 'o2']) for (const v of ['love', 'sure', 'no']) expect(html).toContain(`https://site/vote?o=${id}&amp;v=${v}`);
  });
  it('escapes everything that came from the web', () => {
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('B&amp;B Theatres');
    expect(html).toContain('&quot;both&quot;');
  });
  it('shows a zero cost as no cost and says it is a trial for one person', () => {
    expect(html).toContain('no cost for two');
    expect(html).toContain('only you are getting these');
  });
});

describe('vote pages', () => {
  it('the confirm page records nothing by itself: its button POSTs the token', () => {
    const p = renderConfirmPage(o, 'love', 'abc.def');
    expect(p).toContain('method="post"');
    expect(p).toContain('action="/api/spark/date-vote?t=abc.def"');
    expect(p).not.toContain('<script');
    expect(p).toContain('&lt;script&gt;');
  });
  it('done and error pages escape their text', () => {
    expect(renderDonePage(o, 'no')).toContain('Not this week');
    expect(renderErrorPage('<b>x</b>')).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});
