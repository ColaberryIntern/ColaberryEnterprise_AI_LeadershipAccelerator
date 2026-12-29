/**
 * The point of this suite is the parity test.
 *
 * Ali's approved signature lives in the inbox-zero kit, which does not ship into the
 * backend container, so backend code cannot read it at runtime and has to hold its own
 * copy. Two copies with nothing between them is precisely how four different signatures
 * came to exist. This asserts the two are the same words, so the copy cannot drift
 * silently: change one and this fails.
 */

import * as path from 'path';
import {
  ALI_IDENTITY,
  ALI_TAGLINE_LINES,
  ALI_CONTACT_LINE,
  ALI_CARD,
  ALI_TITLE_PATTERN,
  aliSignatureText,
} from '../aliSignature';

const KIT = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '.claude',
  'skills',
  'inbox-zero',
  'scripts',
  'sendAsAli.js',
);

/**
 * sendAsAli.js runs its send path when SEND_JSON is set and only then. Deleting it first
 * means requiring the module here reads its constants without trying to send anything.
 */
function requireKit(): { PLAIN_SIG: string } {
  const saved = process.env.SEND_JSON;
  delete process.env.SEND_JSON;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    return require(KIT);
  } finally {
    if (saved !== undefined) process.env.SEND_JSON = saved;
  }
}

describe('aliSignature, against the approved kit', () => {
  it('produces exactly the signature the kit sends', () => {
    const { PLAIN_SIG } = requireKit();
    expect(aliSignatureText('full')).toBe(PLAIN_SIG);
  });

  it('is safe to require: the kit does not send when SEND_JSON is unset', () => {
    // If a future edit makes sendAsAli.js send on import, this suite would try to mail
    // somebody during CI. Proving the guard still holds is cheaper than discovering that.
    const before = process.env.SEND_JSON;
    expect(() => requireKit()).not.toThrow();
    expect(process.env.SEND_JSON).toBe(before);
  });
});

describe('aliSignature identity', () => {
  it('uses the pipe separator Ali approved', () => {
    expect(ALI_IDENTITY.title).toBe('Managing Director | Forward Deployed AI Engineer');
  });

  it('never writes the title retired on 2026-11-17', () => {
    expect(aliSignatureText('full')).not.toMatch(/AI Systems Architect/);
    expect(aliSignatureText('letter')).not.toMatch(/AI Systems Architect/);
  });

  it('keeps the two spaces either side of the pipe in the contact line', () => {
    // A tidy-up to single spaces is a silent change to every signature, so it is pinned.
    expect(ALI_CONTACT_LINE).toBe('ali@colaberry.com  |  enterprise.colaberry.ai');
  });

  it('drops the postal address, as Ali decided on 2026-12-10', () => {
    expect(aliSignatureText('full')).not.toMatch(/Chisholm/i);
  });

  it('links the card with the signature lead source, so a scan is attributed', () => {
    // `sig` is the live "Email signature" source. The QR code in the HTML block encodes
    // this same URL, and the text version must send a text-only reader to the same place.
    expect(ALI_CARD).toEqual({ label: 'My card', url: 'https://enterprise.colaberry.ai/ali?s=sig' });
  });
});

describe('the short card signature approved on 2026-12-29', () => {
  it('full is exactly the five approved lines', () => {
    expect(aliSignatureText('full').split('\n')).toEqual([
      ALI_IDENTITY.name,
      ALI_IDENTITY.title,
      'We Build AI Systems. We Build AI Talent.',
      'ali@colaberry.com  |  enterprise.colaberry.ai',
      'My card: https://enterprise.colaberry.ai/ali?s=sig',
    ]);
  });

  it('full carries the card link and none of the lines Ali removed', () => {
    const full = aliSignatureText('full');
    expect(full).toContain('https://enterprise.colaberry.ai/ali?s=sig');
    for (const gone of [
      'Reimagining how humans and AI work together.',
      'AI training, business process redesign & custom AI software.',
      'Transform Your Business with AI',
      'Become a Forward Deployed AI Engineer',
      'myfreeaiclass',
    ]) {
      expect(full).not.toContain(gone);
      expect(aliSignatureText('letter')).not.toContain(gone);
    }
  });

  it('no longer carries the company as a line of its own', () => {
    // The company stays in ALI_IDENTITY for other uses; the signature dropped it.
    for (const variant of ['full', 'letter'] as const) {
      expect(aliSignatureText(variant)).not.toContain(ALI_IDENTITY.company);
    }
  });
});

describe('aliSignature variants', () => {
  it('letter is full without the card line, and keeps everything above it', () => {
    const full = aliSignatureText('full');
    const letter = aliSignatureText('letter');

    expect(full.startsWith(letter)).toBe(true);
    expect(full).toContain(ALI_CARD.url);
    expect(letter).not.toContain(ALI_CARD.url);
    expect(letter.split('\n')).toHaveLength(4);
    expect(letter.endsWith(ALI_CONTACT_LINE)).toBe(true);
  });

  it('carries the name, title and the tagline in both variants', () => {
    expect(ALI_TAGLINE_LINES).toEqual(['We Build AI Systems. We Build AI Talent.']);
    for (const variant of ['full', 'letter'] as const) {
      const out = aliSignatureText(variant);
      expect(out).toContain(ALI_IDENTITY.name);
      expect(out).toContain(ALI_IDENTITY.title);
      for (const line of ALI_TAGLINE_LINES) expect(out).toContain(line);
    }
  });

  it('defaults to full', () => {
    expect(aliSignatureText()).toBe(aliSignatureText('full'));
  });

  it('has no trailing newline, so a caller controls its own spacing', () => {
    expect(aliSignatureText('full')).not.toMatch(/\n$/);
    expect(aliSignatureText('letter')).not.toMatch(/\n$/);
  });
});

describe('house rules the signature itself must obey', () => {
  it('contains no em or en dash, which mandrillPreflight hard-fails on', () => {
    for (const variant of ['full', 'letter'] as const) {
      expect(aliSignatureText(variant)).not.toMatch(/[—–]/);
    }
  });

  it('contains no emoji', () => {
    for (const variant of ['full', 'letter'] as const) {
      expect(aliSignatureText(variant)).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2700}-\u{27BF}]/u);
    }
  });

  it('never advertises the word "free", which Texas rules forbid for this program', () => {
    // myfreeaiclass.com is a settled domain and is not the advertised word, so the check
    // is on prose rather than on URLs.
    const prose = aliSignatureText('full').replace(/https?:\/\/\S+/g, '');
    expect(prose).not.toMatch(/\bfree\b/i);
  });
});

describe('ALI_TITLE_PATTERN, which reads rather than writes', () => {
  it('recognises the approved pipe form', () => {
    expect(ALI_TITLE_PATTERN.test('Managing Director | Forward Deployed AI Engineer')).toBe(true);
  });

  it('still recognises the slash form older bodies carry', () => {
    expect(ALI_TITLE_PATTERN.test('Managing Director / Forward Deployed AI Engineer')).toBe(true);
  });

  it('still recognises the retired title, so an old signed body is not read as unsigned', () => {
    // Recognising it prevents the style linter demanding a second signature and creating
    // the double sign-off it exists to prevent.
    expect(ALI_TITLE_PATTERN.test('Managing Director / AI Systems Architect')).toBe(true);
  });

  it('recognises the AI-less title, which is how a stale one stayed invisible', () => {
    // The campaign signature carried this wording until 2026-12-11. A read matcher blind to
    // it reports a stale title as no title at all, which is worse than reporting it.
    expect(ALI_TITLE_PATTERN.test('Managing Director | Forward Deployed Engineer')).toBe(true);
    expect(ALI_TITLE_PATTERN.test('Managing Director / Forward Deployed Engineer')).toBe(true);
  });

  it('does not fire on his name alone, which is a mention and not a signature', () => {
    expect(ALI_TITLE_PATTERN.test('Ali Muwwakkil asked for this on Thursday.')).toBe(false);
  });

  it('does not fire on the role itself, which is correct copy in dozens of places', () => {
    // "Forward Deployed Engineer" is the industry name for the job, and it appears across
    // program copy, pricing pages and decks where it is RIGHT. Only his own title needs AI,
    // so the matcher must need the "Managing Director" prefix and not the role alone.
    expect(ALI_TITLE_PATTERN.test('Your people become Forward Deployed Engineers.')).toBe(false);
    expect(ALI_TITLE_PATTERN.test('the Forward Deployed Engineer path')).toBe(false);
  });

  it('is not a global regex, whose lastIndex would make a second test fail', () => {
    const body = 'Managing Director | Forward Deployed AI Engineer';
    expect(ALI_TITLE_PATTERN.test(body)).toBe(true);
    expect(ALI_TITLE_PATTERN.test(body)).toBe(true);
  });
});
