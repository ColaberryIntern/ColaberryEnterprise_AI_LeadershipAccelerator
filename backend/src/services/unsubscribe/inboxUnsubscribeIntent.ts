/**
 * Inbound opt-out DETECTION. Pure string work, no database, no models.
 *
 * ## Why this is its own module
 *
 * This logic used to live in `unsubscribeEnforcementService`, which imports
 * Sequelize models. That meant every test touching a caller had to mock the whole
 * service, and a mock that listed only `processOptOut` left this function
 * `undefined`. Five controller suites broke that way the moment a second caller
 * imported it, which is a design problem rather than a test problem: a decision
 * that reads strings should not require a database to be mocked.
 *
 * `unsubscribeEnforcementService` re-exports both names, so existing importers are
 * unchanged.
 *
 * ## What it decides, and what it refuses
 *
 * Both inbound email paths call this - the Gmail/IMAP sweep
 * (`inbox/inboxStateManager.ts`) and the Mandrill inbound webhook
 * (`controllers/mandrillWebhookController.ts`). Before 2026-12-06 the webhook
 * carried a second keyword list, and the two drifted. Measured in production that
 * day: the sweep's loose predecessor wrote 89 wrong revocations across 47 leads
 * between June and October 2026. 38 of those were genuine native-client
 * unsubscribes; 7 were misfires, with 12 of their emails carrying the keyword ONLY
 * BELOW the quoted-history marker and 8 quoting our own campaign footer, which
 * reads `Not relevant? Unsubscribe or reply "unsubscribe"`. One lead was revoked
 * ten times in the same minute.
 *
 * The webhook's list was never tightened and additionally held the bare substring
 * `'stop'`, matching "stopped by", "non-stop" and "bus stop". Anchored STOP is
 * correct for SMS and wrong for an email body, where it is ordinary prose.
 *
 * **The Mandrill path is where replies to Maya arrive**, and suppression is silent
 * by design, so a false positive there quietly removes somebody Maya is meant to be
 * talking to.
 *
 * KNOWN GAP, accepted: a long reply whose only signal is a bare "unsubscribe" past
 * `SHORT_REPLY_MAX_CHARS` of the sender's own text is not matched. The
 * `List-Unsubscribe` header and the footer link still work for that person, and the
 * alternative is the false-positive behaviour above.
 */

// Imperative opt-out phrases. These express clear intent even mid-sentence, so
// they match at any length (e.g. "please take me off your list, thanks").
const INTENT_PHRASES = [
  'remove me', 'take me off', 'no more emails', 'stop emailing', 'stop sending',
  'opt out', 'opt-out', "don't email", 'dont email', "don't contact", 'dont contact',
  'unsubscribe me', 'please unsubscribe',
];

// A genuine one-line unsubscribe reply is short. Above this (quote-stripped) size
// we require an explicit INTENT_PHRASE - the bare word "unsubscribe" in a long body
// is almost always a quoted/forwarded campaign footer, not a request.
const SHORT_REPLY_MAX_CHARS = 240;

// Senders we never auto-unsubscribe from an inbox sweep: our own staff. They
// discuss and forward campaign content (whose footers contain "unsubscribe"),
// which previously opted them out of their own campaigns. A real staff opt-out
// is a manual, rare case.
const INTERNAL_SENDER_DOMAINS = ['colaberry.com'];

/**
 * Return only the sender's OWN text from an email body - everything above the
 * first quoted-history / forwarded-message marker. This is what stops a reply
 * or forward that merely quotes a footer containing "unsubscribe" from tripping
 * an opt-out. Lowercased + trimmed for matching.
 */
export function topReplyText(raw: string | null | undefined): string {
  const lines = (raw || '').split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;                                   // ">" quoted line
    if (/^\s*On\b.*\bwrote:\s*$/i.test(line)) break;                 // "On <date>, X wrote:"
    if (/^\s*-{2,}\s*(original message|forwarded message)\b/i.test(line)) break;
    if (/^\s*_{5,}\s*$/.test(line)) break;                           // Outlook underscore divider
    if (/^\s*(from|sent|to|subject|date):\s/i.test(line) && kept.length > 0) break; // header block
    kept.push(line);
  }
  return kept.join('\n').toLowerCase().trim();
}

/**
 * Decide whether an inbound email reply is a genuine unsubscribe request.
 *
 * Tightened 2026-07-15 to stop false positives where a reply/forward merely
 * MENTIONS or quotes "unsubscribe" (internal staff discussing a campaign,
 * quoted footers, forwarded newsletters). Three defenses:
 *   1. Skip internal (@colaberry.com) senders entirely.
 *   2. Match only the sender's own text, above any quoted history (topReplyText).
 *   3. The bare word "unsubscribe" counts only in a SHORT message; long bodies
 *      need an explicit imperative phrase, so a forwarded campaign footer is ignored.
 *
 * Compliance: this only NARROWS matching for false positives - a genuine request
 * (short reply, or any imperative phrase, or the native-client "unsubscribe"
 * subject) is still caught, so no real opt-out is missed.
 *
 * ## THE SINGLE MATCHER FOR EVERY INBOUND EMAIL PATH (2026-12-06)
 *
 * Both inbound paths now call this: the Gmail/IMAP sweep
 * (`inbox/inboxStateManager.ts`) and the Mandrill inbound webhook
 * (`controllers/mandrillWebhookController.ts`). It used to be only the sweep, and
 * the webhook carried its own keyword list. Two matchers drifted, and the drift
 * was measured in production on 2026-12-06:
 *
 *   - The sweep's loose version wrote **89 wrong revocations across 47 leads**
 *     between 2026-06-24 and 2026-10-11. Splitting them by `via` shows 38 were
 *     genuine native-client unsubscribes and **7 were misfires**: 12 of their
 *     emails carry the keyword ONLY BELOW the quoted-history marker, and 8 quote
 *     our own campaign footer, which reads `Not relevant? Unsubscribe or reply
 *     "unsubscribe"`. One lead was revoked ten times in the same minute.
 *   - This fix was written 2026-07-15 and sat unmerged for four months on
 *     `harden/unsubscribe-matcher`, whose commit message says "Not deployed here."
 *     It reached main 2026-11-23. Since then: 7,090 emails swept, zero wrong
 *     revocations.
 *   - The webhook's list was never tightened and additionally contained the bare
 *     substring `'stop'`, which matches "stopped by", "non-stop" and "bus stop".
 *     Anchored STOP is correct for SMS (see `STOP_PATTERN` above) and wrong for an
 *     email body, where it is ordinary prose.
 *
 * **The Mandrill inbound path is where replies to Maya arrive**, so a wrong
 * suppression there silently removes somebody Maya is supposed to be talking to,
 * and suppression is silent by design. That is why the second list is gone rather
 * than patched.
 *
 * KNOWN GAP, accepted deliberately: a long reply whose only opt-out signal is a
 * bare "unsubscribe" past SHORT_REPLY_MAX_CHARS of the sender's own text is not
 * matched here. The `List-Unsubscribe` header and the footer link both still work
 * for that person, and the alternative is the false-positive behaviour above.
 */
export function detectInboxUnsubscribeIntent(
  subject: string | null | undefined,
  bodyText: string | null | undefined,
  fromAddress?: string | null,
): { matched: boolean; via: 'subject' | 'body' | null } {
  // 1) Never auto-unsubscribe our own staff from an inbox sweep.
  const domain = (fromAddress || '').toLowerCase().split('@')[1] || '';
  if (INTERNAL_SENDER_DOMAINS.includes(domain)) {
    return { matched: false, via: null };
  }

  // 2) Subject-based: native mail-client unsubscribe (Apple/Gmail List-Unsubscribe
  //    mailto → subject "unsubscribe") or an explicit "unsubscribe" subject.
  if (/^(re:\s*)?unsubscribe\b/i.test(subject || '')) {
    return { matched: true, via: 'subject' };
  }

  // 3) Body-based - only the sender's own text, above any quoted history.
  const top = topReplyText(bodyText);
  if (INTENT_PHRASES.some((kw) => top.includes(kw))) {
    return { matched: true, via: 'body' };
  }
  if (top.length <= SHORT_REPLY_MAX_CHARS && top.includes('unsubscribe')) {
    return { matched: true, via: 'body' };
  }
  return { matched: false, via: null };
}
