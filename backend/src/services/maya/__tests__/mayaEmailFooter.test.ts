/**
 * The footer every Maya email must carry, and the two things about it that are easy to get wrong.
 *
 * 1. It is PLAIN TEXT. The tempting fix for "Maya's emails have no unsubscribe link" was to run
 *    her body through `wrapEmailHtml`, which already ends in one. That would have broken the
 *    standing rule that her body is plain text (C122), so these tests assert there is no HTML in
 *    the output at all - they would fail if somebody "fixed" this by wrapping.
 *
 * 2. The URL is signed over the LEAD's address. `unsubscribeController` verifies the signature
 *    against the lead's stored email, so a link signed with a test-mode redirect address fails
 *    verification every time - a broken opt-out on exactly the sends being tested.
 */
jest.mock('../../../config/env', () => ({
  env: {
    unsubscribeSecret: 'test-secret-not-a-real-one',
    publicAppUrl: 'https://enterprise.colaberry.ai',
  },
}));

import { appendMayaEmailFooter, mayaUnsubscribeUrl } from '../mayaEmailFooter';
import { verifyUnsubscribe } from '../../unsubscribeTokenService';

const BODY = "Hi, I'm Maya, an AI assistant on Colaberry's admissions team.\n\nShort note here.";
const LEAD = 4211;
const EMAIL = 'sam@example.com';

describe('the footer carries what the law requires, in the register the email is written in', () => {
  it('adds a physical postal address, which must be in the message and not on a linked page', () => {
    const out = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    expect(out).toContain('200 Chisholm Place, Suite 200, Plano, TX 75075');
  });

  it('adds a working opt-out link and a reply-in-words alternative', () => {
    const out = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    expect(out).toContain('/api/unsubscribe?lid=4211&sig=');
    expect(out.toLowerCase()).toContain('reply with the word unsubscribe');
  });

  it('keeps the original body intact, at the top', () => {
    const out = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    expect(out.startsWith("Hi, I'm Maya")).toBe(true);
    expect(out).toContain('Short note here.');
  });

  it('is PLAIN TEXT: no tags, no doctype, nothing that reads as a marketing document', () => {
    const out = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    // The guard against "fixing" this with wrapEmailHtml. Any HTML here is the regression.
    expect(out).not.toMatch(/<[a-z!/]/i);
    expect(out).not.toContain('DOCTYPE');
  });

  it('never uses the banned word, and uses no em dash', () => {
    const out = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    expect(out).not.toMatch(/\bfree\b/i);
    expect(out).not.toMatch(/[—–]/);
  });
});

describe('the link actually verifies, which is the only thing that makes it an opt-out', () => {
  it('produces a signature the controller accepts for that lead and address', () => {
    const url = new URL(mayaUnsubscribeUrl(LEAD, EMAIL));
    const sig = url.searchParams.get('sig') ?? '';
    expect(verifyUnsubscribe(LEAD, EMAIL, sig)).toBe(true);
  });

  it('REJECTS the same signature for a different address, so it cannot opt somebody else out', () => {
    const url = new URL(mayaUnsubscribeUrl(LEAD, EMAIL));
    const sig = url.searchParams.get('sig') ?? '';
    expect(verifyUnsubscribe(LEAD, 'someone-else@example.com', sig)).toBe(false);
    expect(verifyUnsubscribe(9999, EMAIL, sig)).toBe(false);
  });

  it('the body link and the header URL are the same string, so they cannot drift apart', () => {
    const header = mayaUnsubscribeUrl(LEAD, EMAIL);
    expect(appendMayaEmailFooter(BODY, LEAD, EMAIL)).toContain(header);
  });

  it('is case-insensitive about the address, matching the controller normalization', () => {
    const a = mayaUnsubscribeUrl(LEAD, EMAIL);
    const b = mayaUnsubscribeUrl(LEAD, EMAIL.toUpperCase());
    expect(a).toBe(b);
  });
});

describe('applying it twice is a no-op, because a replay re-composes the body', () => {
  it('does not stack two postal addresses or two links', () => {
    const once = appendMayaEmailFooter(BODY, LEAD, EMAIL);
    const twice = appendMayaEmailFooter(once, LEAD, EMAIL);
    expect(twice).toBe(once);
    expect(twice.match(/Chisholm Place/g)).toHaveLength(1);
    expect(twice.match(/api\/unsubscribe/g)).toHaveLength(1);
  });
});

describe('boundary cases', () => {
  it('an empty body still gets a complete footer rather than a bare link', () => {
    const out = appendMayaEmailFooter('', LEAD, EMAIL);
    expect(out).toContain('Chisholm Place');
    expect(out).toContain('/api/unsubscribe?lid=');
  });

  it('trailing whitespace on the body does not produce a gap of blank lines', () => {
    const out = appendMayaEmailFooter(`${BODY}\n\n\n   `, LEAD, EMAIL);
    expect(out).not.toMatch(/\n{3,}/);
  });
});
