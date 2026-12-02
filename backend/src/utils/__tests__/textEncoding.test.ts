import { decodeHtmlEntities, decodeUploadFilename, repairMojibake } from '../textEncoding';

/** What busboy does to a UTF-8 filename: each byte becomes one Latin-1 character. */
const asLatin1 = (s: string): string => Buffer.from(s, 'utf8').toString('latin1');

describe('textEncoding: undo UTF-8 read as Latin-1 (the "â€”" in artifact names)', () => {
  it('repairs the real prod filename, byte for byte', () => {
    // From prod, 10 Nov 2026: bytes c3 a2 c2 80 c2 94 where an em-dash (e2 80 94) belongs.
    const damaged = Buffer.from('4275696c6420446179204c616220' + 'c3a2c280c294' + '20596f757220466972737420414920576f726b666c6f772e706466', 'hex').toString('utf8');
    expect(repairMojibake(damaged)).toBe('Build Day Lab — Your First AI Workflow.pdf');
  });

  it('repairs text damaged twice (the triple-encoded field guide filename)', () => {
    const twice = asLatin1(asLatin1('Software Engineer Field Guide — Colaberry.html'));
    expect(repairMojibake(twice)).toBe('Software Engineer Field Guide — Colaberry.html');
  });

  it('repairs a title that mixes our clean em-dash with a damaged filename', () => {
    const title = `Build Your First AI Workflow — ${asLatin1('Build Day Lab — Your First AI Workflow.pdf')}`;
    expect(repairMojibake(title)).toBe('Build Your First AI Workflow — Build Day Lab — Your First AI Workflow.pdf');
  });

  it('never touches clean text or genuine Latin-1', () => {
    for (const s of ['plain.pdf', 'café notes.docx', 'Naïve × 2', 'Build — Expo', '日本語.pdf', '']) {
      expect(repairMojibake(s)).toBe(s);
    }
    expect(repairMojibake(null)).toBeNull();
  });

  it('is idempotent: repairing twice equals repairing once', () => {
    const damaged = asLatin1('A — B ’s file.pdf');
    expect(repairMojibake(repairMojibake(damaged))).toBe(repairMojibake(damaged));
  });

  it('decodeUploadFilename recovers what the browser sent', () => {
    expect(decodeUploadFilename(asLatin1('résumé — final.pdf'))).toBe('résumé — final.pdf');
    expect(decodeUploadFilename('report.pdf')).toBe('report.pdf');
    expect(decodeUploadFilename(undefined)).toBeUndefined();
  });
});

/**
 * The brain reads third-party event titles that arrive entity-encoded and puts them into a PLAIN
 * TEXT email, where no browser decodes them. These cases are the production schedule of
 * 2026-12-02, plus the ways a decoder goes wrong.
 */
describe('decodeHtmlEntities: entity-encoded third-party titles reaching plain-text copy', () => {
  it('decodes the real event title that was live on the schedule', () => {
    expect(decodeHtmlEntities('My Boss Can&#39;t See That')).toBe("My Boss Can't See That");
  });

  it('decodes the named entities an event feed actually emits', () => {
    expect(decodeHtmlEntities('Tools &amp; Practical Insights')).toBe('Tools & Practical Insights');
    expect(decodeHtmlEntities('Colaberry&rsquo;s accelerator')).toBe("Colaberry's accelerator");
    expect(decodeHtmlEntities('a&nbsp;b')).toBe('a b');
    expect(decodeHtmlEntities('and more&hellip;')).toBe('and more...');
  });

  it('decodes decimal and hex numeric references, in either case', () => {
    expect(decodeHtmlEntities('caf&#233;')).toBe('café');
    expect(decodeHtmlEntities('caf&#xe9;')).toBe('café');
    expect(decodeHtmlEntities('caf&#XE9;')).toBe('café');
  });

  it('NORMALISES dashes rather than decoding them, because outbound copy may not carry one', () => {
    // The whole point: a third-party title must not be able to put a character in our copy that
    // the outbound preflight rejects.
    expect(decodeHtmlEntities('AI Friday &mdash; Trends')).toBe('AI Friday  -  Trends');
    expect(decodeHtmlEntities('Week &ndash; Two')).toBe('Week  -  Two');
    expect(decodeHtmlEntities('Week &#8212; Two')).toBe('Week  -  Two');
    expect(decodeHtmlEntities('AI Friday &mdash; Trends')).not.toMatch(/[–—]/);
  });

  it('is a SINGLE pass, so deliberately double-encoded text is not unwrapped twice', () => {
    // `&amp;#39;` means the literal text `&#39;`. A second pass would turn it into an apostrophe,
    // which is how an entity decoder becomes an injection vector.
    expect(decodeHtmlEntities('&amp;#39;')).toBe('&#39;');
    expect(decodeHtmlEntities('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
  });

  it('leaves an unknown entity exactly as it is rather than inventing a character', () => {
    expect(decodeHtmlEntities('a &foo; b')).toBe('a &foo; b');
    expect(decodeHtmlEntities('100 &percnt; done')).toBe('100 &percnt; done');
  });

  it('refuses a code point that is not a character', () => {
    expect(decodeHtmlEntities('&#xD800;')).toBe('&#xD800;');
    expect(decodeHtmlEntities('&#0;')).toBe('&#0;');
    expect(decodeHtmlEntities('&#99999999;')).toBe('&#99999999;');
  });

  it('passes ordinary text, empty values and nullish values straight through - the control', () => {
    expect(decodeHtmlEntities('AI Internship Presentation Event')).toBe('AI Internship Presentation Event');
    expect(decodeHtmlEntities('a & b')).toBe('a & b');
    expect(decodeHtmlEntities('')).toBe('');
    expect(decodeHtmlEntities(null)).toBeNull();
    expect(decodeHtmlEntities(undefined)).toBeUndefined();
  });
});
