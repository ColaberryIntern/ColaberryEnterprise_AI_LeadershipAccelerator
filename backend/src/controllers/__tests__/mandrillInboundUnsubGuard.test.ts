/**
 * Regression tests for the Mandrill inbound opt-out detector.
 *
 * The webhook used to carry its OWN keyword list, separate from the one the inbox
 * sweep uses. That list matched the whole raw body with no quote stripping, had no
 * staff exemption, and included the bare substring `'stop'`.
 *
 * Measured in production 2026-12-06: the sweep's equivalent list wrote 89 wrong
 * revocations across 47 leads, 7 of them demonstrable misfires. The sweep was fixed
 * 2026-11-23; this path never was. **It is the path replies to Maya arrive on**, and
 * suppression is silent, so a false positive here quietly removes somebody Maya is
 * meant to be talking to.
 *
 * Two kinds of test here, and both are needed:
 *   1. BEHAVIOUR - the shared detector refuses the prose the old list broke on.
 *   2. WIRING - the controller actually calls that detector. Behaviour tests on a
 *      function nothing calls is exactly the trap this workstream already hit twice
 *      (the dead `explorer_welcome` template, and a validator whose caller discarded
 *      its verdict), so the wiring is pinned rather than assumed.
 */

import fs from 'fs';
import path from 'path';
import {
  detectInboxUnsubscribeIntent,
} from '../../services/unsubscribeEnforcementService';

/** The list that used to live in the webhook, kept ONLY to prove the regression was real. */
const OLD_WEBHOOK_KEYWORDS = [
  'unsubscribe', 'stop', 'remove me', 'opt out', 'opt-out', 'take me off',
  'no more emails', 'stop emailing', "don't email", 'dont email',
  "don't contact", 'dont contact',
];

function oldListWouldMatch(body: string): boolean {
  const lower = body.toLowerCase().trim();
  return OLD_WEBHOOK_KEYWORDS.some((kw) => lower.includes(kw));
}

const PROSPECT = 'someone@example.test';

describe('Mandrill inbound: prose that the bare "stop" substring used to catch', () => {
  const PROSE = [
    'I stopped by your campus last week and loved it.',
    'The non-stop pace of the program is what I want.',
    'Can you tell me where the nearest bus stop is?',
    'We stopped our old vendor and are looking for a replacement.',
  ];

  it.each(PROSE)('does NOT opt out: %s', (body) => {
    const detection = detectInboxUnsubscribeIntent('Re: Your AI program', body, PROSPECT);
    expect(detection.matched).toBe(false);
  });

  it('CONTROL: the OLD list really did match every one of those', () => {
    // Without this the tests above could pass against a bug that never existed,
    // and the whole change would be unjustified.
    for (const body of PROSE) {
      expect(oldListWouldMatch(body)).toBe(true);
    }
  });
});

describe('Mandrill inbound: a reply quoting our own footer', () => {
  // The campaign wrapper writes: Not relevant? Unsubscribe or reply "unsubscribe".
  // Quoted back, that made EVERY reply to a campaign look like an opt-out.
  const QUOTED_FOOTER = [
    'Thanks, this looks interesting. Can we talk Thursday?',
    '',
    'On Mon, Jul 14, 2026 at 9:02 AM Colaberry <info@colaberry.com> wrote:',
    '> Here is what the program covers.',
    '> Not relevant? Unsubscribe or reply "unsubscribe".',
  ].join('\n');

  it('does NOT opt out when the only "unsubscribe" is below the quote marker', () => {
    expect(detectInboxUnsubscribeIntent('Re: Your AI program', QUOTED_FOOTER, PROSPECT).matched)
      .toBe(false);
  });

  it('CONTROL: the OLD list matched that reply, which is the measured defect', () => {
    expect(oldListWouldMatch(QUOTED_FOOTER)).toBe(true);
  });

  it('still opts out when the request is the sender OWN text above the quote', () => {
    const real = [
      'Please remove me from this list.',
      '',
      'On Mon, Jul 14, 2026 at 9:02 AM Colaberry <info@colaberry.com> wrote:',
      '> Here is what the program covers.',
    ].join('\n');
    const detection = detectInboxUnsubscribeIntent('Re: Your AI program', real, PROSPECT);
    expect(detection.matched).toBe(true);
    expect(detection.via).toBe('body');
  });
});

describe('Mandrill inbound: staff are not auto-unsubscribed', () => {
  it('skips an internal sender even when the body says unsubscribe', () => {
    const detection = detectInboxUnsubscribeIntent(
      'Re: campaign copy', 'unsubscribe', 'ali@colaberry.com',
    );
    expect(detection.matched).toBe(false);
  });

  it('CONTROL: the same body from an external sender DOES match', () => {
    // Proves the staff exemption is what refused it, not the body.
    expect(detectInboxUnsubscribeIntent('Re: campaign copy', 'unsubscribe', PROSPECT).matched)
      .toBe(true);
  });
});

describe('Mandrill inbound: genuine opt-outs are still honoured', () => {
  it('a native mail-client unsubscribe subject', () => {
    const d = detectInboxUnsubscribeIntent('Unsubscribe', '', PROSPECT);
    expect(d.matched).toBe(true);
    expect(d.via).toBe('subject');
  });

  it('a short bare "unsubscribe" reply', () => {
    expect(detectInboxUnsubscribeIntent('Re: hello', 'unsubscribe', PROSPECT).matched).toBe(true);
  });

  it.each([
    'please take me off this list',
    'opt out please',
    'stop emailing me',
    'no more emails thanks',
  ])('an imperative phrase: %s', (body) => {
    expect(detectInboxUnsubscribeIntent('Re: hello', body, PROSPECT).matched).toBe(true);
  });
});

describe('WIRING: the webhook uses the shared detector, not its own list', () => {
  const controllerPath = path.join(__dirname, '..', 'mandrillWebhookController.ts');
  const src = fs.readFileSync(controllerPath, 'utf8');

  it('CONTROL: the scan is reading the real controller', () => {
    // A scan pointed at the wrong file would make every assertion below vacuous.
    expect(src.length).toBeGreaterThan(1000);
    expect(src).toContain("'inbound_reply'");
  });

  it('no longer defines its own keyword list', () => {
    expect(src).not.toContain('unsubExactKeywords');
  });

  it('calls the shared detector with the subject, body and sender', () => {
    expect(src).toContain('detectInboxUnsubscribeIntent(subject, body, fromEmail)');
  });

  it('records the surface that matched, so a suppression can be reviewed later', () => {
    // The old reason stored the first 100 chars of the raw body, which is not
    // where the match came from. That is why the production rows could not be
    // judged right or wrong without reading the original emails.
    expect(src).toContain('Inbound email opt-out (${detection.via})');
  });
});
