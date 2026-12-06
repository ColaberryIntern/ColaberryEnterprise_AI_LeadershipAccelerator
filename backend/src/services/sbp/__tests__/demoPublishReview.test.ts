import {
  reviewDemoPublish,
  sharedRuns,
  words,
  MIN_RUN_WORDS,
  MIN_RUN_CONTENT_WORDS,
  MIN_PROSE_WORDS,
  type ClientStatement,
} from '../demoSpec/publishReview';

const said = (text: string, verbatim = true): ClientStatement => ({ label: 'quote', text, verbatim });

describe('publishReview: words', () => {
  it('lowercases, drops punctuation and keeps digits', () => {
    expect(words('Quotes sit for 3 days, then escalate!')).toEqual(
      ['quotes', 'sit', 'for', '3', 'days', 'then', 'escalate'],
    );
  });

  it('treats a number and its spelled form as different words, which is the point', () => {
    expect(words('three days')).not.toEqual(words('3 days'));
  });

  it('survives empty and punctuation-only input', () => {
    expect(words('')).toEqual([]);
    expect(words('   ...  ')).toEqual([]);
  });
});

describe('publishReview: sharedRuns', () => {
  const a = words('our quotes sit for three days before anyone prices them');

  it('finds a run at the threshold and not one below it', () => {
    const five = sharedRuns(a, words('quotes sit for three days'));
    expect(five.map((r) => r.join(' '))).toEqual(['quotes sit for three days']);

    // One word shorter: four words, under MIN_RUN_WORDS, so nothing is reported.
    expect(sharedRuns(a, words('quotes sit for three'))).toEqual([]);
  });

  it('pins the threshold itself, so changing it fails a test rather than drifting quietly', () => {
    expect(MIN_RUN_WORDS).toBe(5);
    expect(MIN_RUN_CONTENT_WORDS).toBe(2);
    expect(MIN_PROSE_WORDS).toBe(6);
  });

  it('refuses a run made only of function words', () => {
    // Nine shared words, every one a stopword: long enough, and worth nothing.
    const left = words('and then it goes to the one who will review');
    const right = words('and then it goes to the one who will review');
    expect(sharedRuns(left, right)).toEqual([]);
  });

  it('counts content words, so one real word beside stopwords is still not enough', () => {
    const left = words('and then it goes to invoicing');
    const right = words('and then it goes to invoicing');
    // "invoicing" is the only content word; MIN_RUN_CONTENT_WORDS is 2.
    expect(sharedRuns(left, right)).toEqual([]);
  });

  it('reports a maximal run once, not every prefix of it', () => {
    const runs = sharedRuns(a, words('our quotes sit for three days before anyone'));
    expect(runs).toHaveLength(1);
    expect(runs[0].join(' ')).toBe('our quotes sit for three days before anyone');
  });

  it('finds two separate runs when the text diverges between them', () => {
    const left = words('quotes sit for three days and the shop rate is never checked twice');
    const right = words('quotes sit for three days but the shop rate is never checked twice');
    const joined = sharedRuns(left, right).map((r) => r.join(' '));
    expect(joined).toContain('quotes sit for three days');
    expect(joined).toContain('the shop rate is never checked twice');
  });

  it('is empty for unrelated text and for empty input', () => {
    expect(sharedRuns(a, words('the weather in Dallas is mild this week'))).toEqual([]);
    expect(sharedRuns(a, [])).toEqual([]);
    expect(sharedRuns([], a)).toEqual([]);
  });
});

describe('publishReview: reviewDemoPublish', () => {
  const spec = {
    app: {
      name: 'Millwork Quoting System',
      descriptor: 'From drawing takeoff and supplier rates to a signed millwork quote',
    },
    screens: {
      quotes: { label: 'Quotes', blurb: 'Quotes sit for three days before anyone prices them' },
    },
    entities: { quote: { fields: [{ key: 'draft_minutes', label: 'Draft' }] } },
  };

  it('finds prose lifted from what the client said, with its path and the statement', () => {
    const r = reviewDemoPublish(spec, [said('Our quotes sit for three days before anyone prices them')]);
    expect(r.overlaps).toHaveLength(1);
    expect(r.overlaps[0].path).toBe('screens.quotes.blurb');
    expect(r.overlaps[0].shared).toBe('quotes sit for three days before anyone prices them');
    expect(r.overlaps[0].words).toBe(9);
    expect(r.overlaps[0].statement.verbatim).toBe(true);
    expect(r.compared).toBe(false);
  });

  it('says nothing when the demo shares no wording with the client', () => {
    const r = reviewDemoPublish(spec, [said('We would like the whole thing to run itself overnight')]);
    expect(r.overlaps).toEqual([]);
    expect(r.compared).toBe(true);
  });

  it('is NOT clean when there was nothing to compare, so zero overlaps cannot pose as a pass', () => {
    const none = reviewDemoPublish(spec, []);
    expect(none.overlaps).toEqual([]);
    expect(none.statements_compared).toBe(0);
    expect(none.compared).toBe(false);

    // A statement too short to hold a run is not something to compare either.
    const short = reviewDemoPublish(spec, [said('too short')]);
    expect(short.statements_compared).toBe(0);
    expect(short.compared).toBe(false);
  });

  it('lists prose for reading but not labels, longest first', () => {
    const r = reviewDemoPublish(spec, []);
    const paths = r.prose.map((p) => p.path);
    expect(paths).toContain('app.descriptor');
    expect(paths).toContain('screens.quotes.blurb');
    // Labels and keys are published, but they are not a reviewer's reading list.
    expect(paths).not.toContain('app.name');
    expect(paths).not.toContain('screens.quotes.label');
    expect(paths).not.toContain('entities.quote.fields[0].key');
    expect(r.prose[0].text.length).toBeGreaterThanOrEqual(r.prose[r.prose.length - 1].text.length);
  });

  it('counts every string it scanned, so the prose list is visibly a subset', () => {
    const r = reviewDemoPublish(spec, []);
    expect(r.strings_scanned).toBe(6);
    expect(r.prose.length).toBeLessThan(r.strings_scanned);
  });

  it('still scans a short label for overlap even though it is not listed as prose', () => {
    // Five words: under MIN_PROSE_WORDS, at MIN_RUN_WORDS. Scanned, not read.
    const r = reviewDemoPublish(
      { entities: { q: { label: 'rush orders skip the check' } } },
      [said('we know that rush orders skip the check and it bites us')],
    );
    expect(r.prose).toEqual([]);
    expect(r.overlaps.map((o) => o.shared)).toEqual(['rush orders skip the check']);
  });

  it('reports the same lifted run against each statement that carries it', () => {
    const r = reviewDemoPublish(spec, [
      said('Quotes sit for three days before anyone prices them'),
      { label: 'pain', text: 'Quotes sit for three days before anyone prices them', verbatim: false },
    ]);
    expect(r.overlaps).toHaveLength(2);
    expect(r.overlaps.map((o) => o.statement.verbatim).sort()).toEqual([false, true]);
  });

  it('orders overlaps longest run first', () => {
    const r = reviewDemoPublish(
      {
        a: 'quotes sit for three days before anyone prices them at all',
        b: 'the shop rate is never checked',
      },
      [
        said('quotes sit for three days before anyone prices them at all'),
        said('the shop rate is never checked'),
      ],
    );
    expect(r.overlaps.length).toBeGreaterThanOrEqual(2);
    expect(r.overlaps[0].words).toBeGreaterThan(r.overlaps[r.overlaps.length - 1].words);
  });

  it('walks arrays and nesting, reporting an indexed path', () => {
    const r = reviewDemoPublish(
      { events: [{ why: 'rush orders skip the pricing check every single time' }] },
      [said('rush orders skip the pricing check every single time here')],
    );
    expect(r.overlaps[0].path).toBe('events[0].why');
  });

  it('handles a spec that is not an object without throwing', () => {
    expect(reviewDemoPublish(null, [said('quotes sit for three days before anyone')]).overlaps).toEqual([]);
    expect(reviewDemoPublish('a bare string that is quite long indeed', []).strings_scanned).toBe(1);
  });
});
