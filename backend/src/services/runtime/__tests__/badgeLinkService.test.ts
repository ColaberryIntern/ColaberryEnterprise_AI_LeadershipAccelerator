/**
 * Mock-free unit tests for the badge-link validator, matching the pattern in
 * claudeStudioValidation.test.ts: the rules are pure, so nothing is mocked.
 *
 * Happy path, failure path, boundaries, and the real mangled input observed in
 * this system's own stored mail.
 *
 * THE CENTRAL RULE UNDER TEST: `/verify/<code>` is the public page a reviewer
 * can open, and `/badges/<id>` is the student's own page behind their session.
 * Accepting the second would store a link that fails for whoever reviews it, so
 * these tests pin which one is proof and which one gets redirected by message.
 */
import {
  validateAcademyBadgeUrl,
  ACADEMY_BADGE_HOST,
  ACADEMY_VERIFY_PATH,
  UNVERIFIED_LINK,
} from '../badgeLinkService';

/** Returns the thrown error, asserting it is a 400 the student can read. */
function thrown(fn: () => unknown): Error & { status?: number } {
  try {
    fn();
  } catch (e) {
    const err = e as Error & { status?: number };
    expect(err.status).toBe(400);
    expect(String(err.message).length).toBeGreaterThan(10);
    return err;
  }
  throw new Error('expected validateAcademyBadgeUrl to throw, but it returned');
}

const CODE = 'aB3dEf9h-kLmNoP_qR2'; // 19 chars, inside the accepted charset
const verify = (code: string) => `https://${ACADEMY_BADGE_HOST}/verify/${code}`;

describe('validateAcademyBadgeUrl - happy path', () => {
  it('accepts a public verify link and returns it unchanged', () => {
    expect(validateAcademyBadgeUrl(verify(CODE))).toBe(verify(CODE));
  });

  it('trims surrounding whitespace from a pasted link', () => {
    expect(validateAcademyBadgeUrl(`  ${verify(CODE)}\n`)).toBe(verify(CODE));
  });

  it('drops a query string, so tracking parameters never reach storage', () => {
    const pasted = `${verify(CODE)}?utm_source=newsletter&utm_medium=email`;
    expect(validateAcademyBadgeUrl(pasted)).toBe(verify(CODE));
  });

  it('drops a fragment', () => {
    expect(validateAcademyBadgeUrl(`${verify(CODE)}#share`)).toBe(verify(CODE));
  });

  it('accepts a host in mixed case, because browsers do', () => {
    expect(validateAcademyBadgeUrl(`https://Academy.Claude.COM/verify/${CODE}`)).toBe(verify(CODE));
  });

  it('accepts the path in mixed case', () => {
    expect(validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/Verify/${CODE}`)).toBe(verify(CODE));
  });

  it('is idempotent: validating its own output returns the same thing', () => {
    const once = validateAcademyBadgeUrl(`${verify(CODE)}?source=gmail`);
    expect(validateAcademyBadgeUrl(once)).toBe(once);
  });

  it('exports the public path, so no caller has to spell it', () => {
    expect(ACADEMY_VERIFY_PATH).toBe('verify');
  });
});

describe('validateAcademyBadgeUrl - the private badge page is not proof', () => {
  // The single most likely paste: the student copies the address bar while
  // looking at their own badge. That page needs their session, so a reviewer
  // opening it sees nothing. It is refused, and the refusal has to teach.
  it('rejects the student own badge page', () => {
    thrown(() => validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/badges/${CODE}`));
  });

  it('rejects the legacy certificate page, which Academy redirects to the badge page', () => {
    thrown(() => validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/certificates/${CODE}`));
  });

  it('tells the student it is private and names the button that produces the public link', () => {
    const e = thrown(() => validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/badges/${CODE}`));
    // Wording comes from Academy's own UI. If Anthropic renames the button this
    // test still passes, but the message is then wrong - that is a real risk
    // and the reason the string lives in one constant.
    expect(e.message).toContain('Copy link');
    expect(e.message.toLowerCase()).toContain('only you');
  });

  it('does not quietly rewrite a badge link into a verify link', () => {
    // Tempting and wrong: the badge id and the verify code are different
    // identifiers, so a swap would fabricate a link to someone else's badge or
    // to nothing. It must fail loudly instead.
    thrown(() => validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/badges/${CODE}`));
  });
});

describe('validateAcademyBadgeUrl - the host is an exact match, not a suffix', () => {
  // This is the SSRF guard. An exact host means loopback, private ranges and
  // cloud metadata are excluded by construction, so each of these must fail
  // even though no rule names them.
  it.each([
    ['http instead of https', `http://${ACADEMY_BADGE_HOST}/verify/${CODE}`],
    ['a lookalike subdomain', `https://academy.claude.com.evil.test/verify/${CODE}`],
    ['a lookalike prefix', `https://notacademy.claude.com/verify/${CODE}`],
    ['a different Anthropic host', `https://claude.com/verify/${CODE}`],
    ['loopback', `https://127.0.0.1/verify/${CODE}`],
    ['localhost', `https://localhost/verify/${CODE}`],
    ['cloud metadata', `https://169.254.169.254/verify/${CODE}`],
    ['a private range', `https://10.0.0.5/verify/${CODE}`],
    ['credentials in the URL', `https://user:pw@${ACADEMY_BADGE_HOST}/verify/${CODE}`],
    ['a javascript scheme', `javascript:alert(1)`],
    ['a data scheme', `data:text/html,hello`],
    ['a file scheme', `file:///etc/passwd`],
  ])('rejects %s', (_label, input) => {
    thrown(() => validateAcademyBadgeUrl(input));
  });
});

describe('validateAcademyBadgeUrl - path must identify a badge', () => {
  it.each([
    ['the Academy home page', `https://${ACADEMY_BADGE_HOST}/`],
    ['a course page, not a badge', `https://${ACADEMY_BADGE_HOST}/courses/claude-code-101`],
    ['the verify index with no code', `https://${ACADEMY_BADGE_HOST}/verify`],
    ['a trailing slash and no code', `https://${ACADEMY_BADGE_HOST}/verify/`],
    ['something nested under the code', `${verify(CODE)}/print`],
  ])('rejects %s', (_label, input) => {
    thrown(() => validateAcademyBadgeUrl(input));
  });

  it('names Claude Academy when the host is wrong, so the student knows where to go', () => {
    const e = thrown(() => validateAcademyBadgeUrl(`https://example.test/verify/${CODE}`));
    expect(e.message).toContain(ACADEMY_BADGE_HOST);
  });
});

describe('validateAcademyBadgeUrl - the mangled link people will actually paste', () => {
  // Observed in this system's own stored mail: the mail client rewrote the
  // link and the identifier was gone, leaving tracking parameters in its place.
  // A student copying from their email pastes exactly this.
  it.each([
    [`https://${ACADEMY_BADGE_HOST}/verify/&source=gmail&ust=17956986`],
    [`https://${ACADEMY_BADGE_HOST}/verify/&amp;source=gmail&amp;ust=1795`],
    [`https://${ACADEMY_BADGE_HOST}/verify/?source=gmail&ust=17956986`],
  ])('rejects the mail-rewritten link %#', (input) => {
    thrown(() => validateAcademyBadgeUrl(input));
  });

  it('tells the student where to copy from instead of their email', () => {
    const e = thrown(() =>
      validateAcademyBadgeUrl(`https://${ACADEMY_BADGE_HOST}/verify/&source=gmail&ust=17956986`)
    );
    // The whole reason this case is separate: a generic "invalid link" would
    // send them back to the same email to repeat the same mistake.
    expect(e.message.toLowerCase()).toContain('email');
    expect(e.message).toContain('Copy link');
  });
});

describe('validateAcademyBadgeUrl - boundaries', () => {
  it('rejects empty and whitespace-only input', () => {
    thrown(() => validateAcademyBadgeUrl(''));
    thrown(() => validateAcademyBadgeUrl('   '));
    thrown(() => validateAcademyBadgeUrl(undefined as unknown as string));
    thrown(() => validateAcademyBadgeUrl(null as unknown as string));
  });

  it('rejects a code shorter than the minimum', () => {
    thrown(() => validateAcademyBadgeUrl(verify('abc')));
  });

  it('accepts a code at the minimum length and rejects one character less', () => {
    const eight = 'abcd1234';
    expect(validateAcademyBadgeUrl(verify(eight))).toContain(eight);
    thrown(() => validateAcademyBadgeUrl(verify(eight.slice(0, 7))));
  });

  it('accepts a code at the maximum length and rejects one character more', () => {
    const max = 'a'.repeat(256);
    expect(validateAcademyBadgeUrl(verify(max))).toContain(max);
    thrown(() => validateAcademyBadgeUrl(verify('a'.repeat(257))));
  });

  it('rejects an overlong link outright', () => {
    thrown(() => validateAcademyBadgeUrl(verify('a'.repeat(3000))));
  });

  it('rejects a code with characters a verify code does not use', () => {
    thrown(() => validateAcademyBadgeUrl(verify('has space')));
    thrown(() => validateAcademyBadgeUrl(verify('semi;colon')));
  });
});

describe('the unverified-link contract', () => {
  it('exports the marker that says the destination was never inspected', () => {
    // The validator deliberately does not fetch. Anything that stores badge
    // proof must carry this marker, so no surface can imply we checked it.
    expect(UNVERIFIED_LINK).toBe('unverified_link');
  });
});
