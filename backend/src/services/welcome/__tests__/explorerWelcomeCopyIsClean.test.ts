/**
 * THE GATE on the Explorer welcome email's copy.
 *
 * This is the test that makes the copy rule bite. The Explorer welcome is a fixed,
 * reviewed template rather than generated text, so the honest place to check a
 * constant is the build - not every send, which would mean rendering the body a
 * second time and screening a private copy while a different one goes out.
 *
 * If somebody edits `explorerWelcomeEmail.ts` and writes a word we are not
 * permitted to advertise, CI goes red here. That is the whole point: the rule is
 * enforced rather than remembered.
 *
 * `buildExplorerWelcomeHtml` is a pure function with no I/O, so this test needs no
 * database, no transporter and no mocks.
 */

import {
  buildExplorerWelcomeHtml,
  EXPLORER_WELCOME_SUBJECT,
} from '../explorerWelcomeEmail';
import { screenWelcomeCopy, stripHtmlForCopyScreen } from '../welcomeCopyGovernance';

/**
 * Representative inputs. The link carries `token` and `next` exactly as
 * `sendPortalWelcome` builds it, including the `&` that becomes `&amp;` in the
 * attribute, so the screen sees the markup it will really see.
 */
const DATA = {
  fullName: 'Jordan Rivera',
  portalLink:
    'https://enterprise.colaberry.ai/portal/verify?token=4f1c2d9a-1111-2222-3333-444455556666&next=%2Fportal%2Ftoday',
};

describe('the shipped Explorer welcome copy', () => {
  const body = buildExplorerWelcomeHtml(DATA);

  it('renders a body at all, so a later assertion cannot pass on an empty string', () => {
    // Every "no banned word found" assertion below would pass trivially against ''.
    expect(typeof body).toBe('string');
    expect(body.length).toBeGreaterThan(500);
    expect(stripHtmlForCopyScreen(body).length).toBeGreaterThan(100);
  });

  it('passes the copy screen on BOTH the subject and the rendered body', () => {
    const result = screenWelcomeCopy({ subject: EXPLORER_WELCOME_SUBJECT, body });
    // Printed rather than summarised, so a failure names the word and the rule.
    expect(result.issues).toEqual([]);
    expect(result.clean).toBe(true);
    // Proves the body really was one of the surfaces screened.
    expect(result.screened).toEqual(['subject', 'body']);
  });

  it('CONTROL: the same screen DOES fail when the banned word is present', () => {
    // Without this, a screen that silently stopped matching would leave the test
    // above green forever. The gate has to be shown to fire.
    const tampered = body.replace('</body>', '<p>This course is free.</p></body>');
    expect(tampered).not.toBe(body);
    const result = screenWelcomeCopy({ subject: EXPLORER_WELCOME_SUBJECT, body: tampered });
    expect(result.clean).toBe(false);
    expect(result.issues.some((i) => i.startsWith('body: '))).toBe(true);
  });

  it('CONTROL: a tampered SUBJECT fails too', () => {
    const result = screenWelcomeCopy({ subject: 'Your free class is ready', body });
    expect(result.clean).toBe(false);
    expect(result.issues.some((i) => i.startsWith('subject: '))).toBe(true);
  });

  it('still carries the sign-in link, which is the reason the email exists', () => {
    // A copy guard must never be "fixed" by removing the magic link. This pins the
    // thing the email is FOR, next to the rules about how it may be worded.
    expect(body).toContain('/portal/verify?token=');
    expect(body).toContain('next=%2Fportal%2Ftoday');
  });
});
