/**
 * RI-2 -- the body parser, tested as data rather than as rendered output.
 *
 * The three reported bugs reduce to three properties here: a paragraph KEEPS its newlines, a
 * marker line BECOMES a list item, and `**`/URLs/emails BECOME typed segments. Everything else in
 * this file exists to pin what must NOT change, because this parser now runs over every community
 * post as well as every announcement, and a body that renders fine today must render identically
 * tomorrow.
 */
import {
  splitBodyBlocks,
  parseInlineMarkup,
  isPlainBody,
} from '../cardBodyMarkup';

describe('splitBodyBlocks', () => {
  it('keeps the newlines inside a paragraph -- bug (a)', () => {
    // The feed collapsed these into one line while the drawer showed them correctly.
    const blocks = splitBodyBlocks('First line\nSecond line\nThird line');
    expect(blocks).toEqual([{ kind: 'para', text: 'First line\nSecond line\nThird line' }]);
  });

  it('splits paragraphs on a blank line', () => {
    const blocks = splitBodyBlocks('One.\n\nTwo.');
    expect(blocks).toEqual([
      { kind: 'para', text: 'One.' },
      { kind: 'para', text: 'Two.' },
    ]);
  });

  it('turns consecutive marker lines into one list -- bug (b)', () => {
    expect(splitBodyBlocks('- apples\n- pears\n- plums')).toEqual([
      { kind: 'ul', items: ['apples', 'pears', 'plums'] },
    ]);
    expect(splitBodyBlocks('* one\n* two')).toEqual([{ kind: 'ul', items: ['one', 'two'] }]);
    expect(splitBodyBlocks('• one\n• two')).toEqual([{ kind: 'ul', items: ['one', 'two'] }]);
  });

  it('recognizes a numbered list and drops the author\'s numbers', () => {
    // <ol> supplies the numbers, so keeping the typed ones would double them.
    expect(splitBodyBlocks('1. first\n2. second\n3. third')).toEqual([
      { kind: 'ol', items: ['first', 'second', 'third'] },
    ]);
    expect(splitBodyBlocks('1) a\n2) b')).toEqual([{ kind: 'ol', items: ['a', 'b'] }]);
  });

  it('separates prose from the list it introduces, in both directions', () => {
    expect(splitBodyBlocks('Bring:\n- a laptop\n- a charger\nSee you there.')).toEqual([
      { kind: 'para', text: 'Bring:' },
      { kind: 'ul', items: ['a laptop', 'a charger'] },
      { kind: 'para', text: 'See you there.' },
    ]);
  });

  it('starts a NEW list when the marker style changes, rather than mixing them', () => {
    expect(splitBodyBlocks('- a\n- b\n1. c\n2. d')).toEqual([
      { kind: 'ul', items: ['a', 'b'] },
      { kind: 'ol', items: ['c', 'd'] },
    ]);
  });

  it('leaves a dash INSIDE a sentence alone', () => {
    // The regression this guards: treating any line containing a dash as a bullet would turn
    // ordinary prose into a list.
    const text = 'The session runs 6:30-8:00 PM - bring questions.';
    expect(splitBodyBlocks(text)).toEqual([{ kind: 'para', text }]);
  });

  it('does not treat an EMPTY marker line as a list item', () => {
    // A bare "-" is far more likely a rule somebody typed, or a stray character, than an
    // intentionally blank bullet.
    expect(splitBodyBlocks('Heads up\n-\nMore text')).toEqual([
      { kind: 'para', text: 'Heads up\n-\nMore text' },
    ]);
  });

  it('does not invent a list from a decimal or a date', () => {
    expect(splitBodyBlocks('3.5 hours of work')).toEqual([{ kind: 'para', text: '3.5 hours of work' }]);
    expect(splitBodyBlocks('2026. A year.')).toEqual([{ kind: 'para', text: '2026. A year.' }]);
  });

  it('returns NOTHING for an empty or whitespace-only body', () => {
    expect(splitBodyBlocks('')).toEqual([]);
    expect(splitBodyBlocks('   \n  \n ')).toEqual([]);
    expect(splitBodyBlocks(null)).toEqual([]);
    expect(splitBodyBlocks(undefined)).toEqual([]);
  });

  it('handles CRLF, which is what a Windows author\'s paste carries', () => {
    expect(splitBodyBlocks('One\r\n\r\n- a\r\n- b')).toEqual([
      { kind: 'para', text: 'One' },
      { kind: 'ul', items: ['a', 'b'] },
    ]);
  });

  it('loses no author text: every non-marker character survives somewhere', () => {
    // The property that matters most for a student-facing body -- a parser may restructure, but
    // it may never silently drop a sentence.
    const body = 'Week 1 is live.\n\nBring:\n- a laptop\n- questions\n\nSee **you** at 6:30.';
    const flat = splitBodyBlocks(body)
      .map((b) => (b.kind === 'para' ? b.text : b.items.join(' ')))
      .join(' ');
    ['Week 1 is live.', 'Bring:', 'a laptop', 'questions', 'See **you** at 6:30.']
      .forEach((fragment) => expect(flat).toContain(fragment));
  });
});

describe('parseInlineMarkup', () => {
  it('promotes **bold** to a bold segment -- bug (b)', () => {
    expect(parseInlineMarkup('Please read **before** Monday')).toEqual([
      { kind: 'text', value: 'Please read ' },
      { kind: 'text', value: 'before', bold: true },
      { kind: 'text', value: ' Monday' },
    ]);
  });

  it('promotes a URL and an email to typed link segments -- bug (b)', () => {
    expect(parseInlineMarkup('See https://colaberry.com/x for details')).toEqual([
      { kind: 'text', value: 'See ' },
      { kind: 'url', value: 'https://colaberry.com/x', href: 'https://colaberry.com/x' },
      { kind: 'text', value: ' for details' },
    ]);
    const email = parseInlineMarkup('Ask hello@example.com');
    expect(email[1]).toEqual({ kind: 'email', value: 'hello@example.com', href: 'mailto:hello@example.com' });
  });

  it('finds LINKS FIRST so a `**` cannot cut a URL in half', () => {
    // The ordering bug this guards: applying bold first would split a query string containing
    // `**` and leave two broken hrefs.
    const out = parseInlineMarkup('go to https://x.test/a?q=**v**&z=1 now');
    const urls = out.filter((s) => s.kind === 'url');
    expect(urls).toHaveLength(1);
    expect(urls[0].href).toContain('q=**v**');
  });

  it('bolds text around a link without touching the href', () => {
    const out = parseInlineMarkup('**Register** at https://evt.test/x');
    expect(out[0]).toEqual({ kind: 'text', value: 'Register', bold: true });
    expect(out.find((s) => s.kind === 'url')?.href).toBe('https://evt.test/x');
  });

  it('leaves unmatched or empty emphasis markers as literal text', () => {
    expect(parseInlineMarkup('2 ** 3 is not bold')).toEqual([{ kind: 'text', value: '2 ** 3 is not bold' }]);
    expect(parseInlineMarkup('a **** b')).toEqual([{ kind: 'text', value: 'a **** b' }]);
  });

  it('returns ONE text segment for a body with no markup -- the common case is unchanged', () => {
    expect(parseInlineMarkup('Just a sentence.')).toEqual([{ kind: 'text', value: 'Just a sentence.' }]);
  });

  it('never builds an href that is not http(s) or mailto', () => {
    // Inherited from `linkify`'s own shape, asserted here because this renderer is what puts the
    // href in the DOM. An author-written body must not be able to produce a javascript: anchor.
    const hostile = 'javascript:alert(1) data:text/html,<script> vbscript:x file:///etc/passwd';
    parseInlineMarkup(hostile).forEach((s) => {
      if (s.kind !== 'text') expect(s.href).toMatch(/^(https?:\/\/|mailto:)/);
    });
  });

  it('handles empty input', () => {
    expect(parseInlineMarkup('')).toEqual([]);
    expect(parseInlineMarkup(null)).toEqual([]);
  });
});

describe('isPlainBody', () => {
  it('is true for text that needs nothing, false for each kind of markup', () => {
    expect(isPlainBody('Just prose.')).toBe(true);
    expect(isPlainBody('Line one\nline two')).toBe(true);   // newlines are CSS, not markup
    expect(isPlainBody('')).toBe(true);
    expect(isPlainBody(null)).toBe(true);

    expect(isPlainBody('- a list')).toBe(false);
    expect(isPlainBody('1. numbered')).toBe(false);
    expect(isPlainBody('**bold**')).toBe(false);
    expect(isPlainBody('https://x.test')).toBe(false);
    expect(isPlainBody('hello@example.com')).toBe(false);
  });

  it('is not confused by a previous call -- the shared regex is reset', () => {
    // A `lastIndex` left behind by a global regex makes the SECOND call answer differently from
    // the first for identical input. Asserted because it is invisible until it bites.
    expect(isPlainBody('**bold**')).toBe(false);
    expect(isPlainBody('**bold**')).toBe(false);
    expect(isPlainBody('plain')).toBe(true);
    expect(isPlainBody('plain')).toBe(true);
  });
});
