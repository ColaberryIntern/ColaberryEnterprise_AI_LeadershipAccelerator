/**
 * aliSignature.ts - the one definition of Ali's email signature for backend code.
 *
 * WHY THIS EXISTS
 *
 * On 2026-12-10 Ali asked why mail sent on his behalf sometimes carries a different
 * signature. It did. A survey of the repo found 81 files naming him beside a
 * "Managing Director" title, and four separate definitions of the block itself:
 *
 *   1. .claude/skills/inbox-zero/assets/ali_signature.html  the one he approved, and
 *      the only one a human reviewed. sendAsAli.js fingerprints it and refuses to send
 *      when it changes.
 *   2. services/email/aliEmailStyle.ts ALI_SIGNATURE_TEXT    appended to every reply
 *      sent as Ali. Carried the retired slash separator, a postal address he had
 *      dropped, and an advisory call to action the approved block does not have.
 *   3. config/emailSignature.ts                              a teal variant with a
 *      different logo. No live consumer, so it drifted unnoticed.
 *   4. a per-file block copied into scripts/lib senders.
 *
 * None of them was wrong on purpose. They were written at different times and nothing
 * tied them together, so each one froze whatever was true the day it was typed.
 *
 * WHAT THIS FILE IS, AND IS NOT
 *
 * It is the source of the WORDS: his name, his title, the company, the tagline, the
 * contact line and the two calls to action. Those must never differ between surfaces,
 * because that is the difference Ali can see.
 *
 * It is not a layout. An email to a partner support queue is deliberately unstyled, and
 * a student note is deliberately plain; forcing one HTML shell on both would be a worse
 * answer than the problem. Callers keep their own markup and take the words from here.
 *
 * The canonical TEXT is asserted against the kit's own PLAIN_SIG in
 * __tests__/aliSignature.test.ts, so this file cannot drift from the block Ali approved
 * without a test failing. That test is the whole point: two copies with no check between
 * them is what produced the four above.
 */

/** The facts that must be identical everywhere. Changing one of these is changing his identity. */
export const ALI_IDENTITY = {
  name: 'Ali Muwwakkil',
  /**
   * The pipe is deliberate, and is what Ali approved on 2026-12-10. Bodies written before
   * the 2026-11-17 program rename carry "Managing Director / AI Systems Architect"; that
   * title is retired and must not be reintroduced.
   */
  title: 'Managing Director | Forward Deployed AI Engineer',
  company: 'Colaberry Inc.',
  email: 'ali@colaberry.com',
  site: 'enterprise.colaberry.ai',
} as const;

/** The three tagline lines, in order. */
export const ALI_TAGLINE_LINES: readonly string[] = [
  'We Build AI Systems. We Build AI Talent.',
  'Reimagining how humans and AI work together.',
  'AI training, business process redesign & custom AI software.',
];

/**
 * The contact line. Two spaces either side of the pipe, which is how the approved block
 * renders it and therefore not a typo to tidy up.
 */
export const ALI_CONTACT_LINE = `${ALI_IDENTITY.email}  |  ${ALI_IDENTITY.site}`;

/** The calls to action, label and target kept together so a label can never point elsewhere. */
export const ALI_CALLS_TO_ACTION: readonly { label: string; url: string }[] = [
  { label: 'Transform Your Business with AI', url: 'https://enterprise.colaberry.ai' },
  /**
   * The utm_source on the live signature's own button is settled and must not be edited.
   * This plain-text form carries the bare URL, as the approved block does.
   */
  { label: 'Become a Forward Deployed AI Engineer', url: 'https://myfreeaiclass.com' },
];

/**
 * `full` is the approved block, calls to action included. It is the default because the
 * surface Ali reads most is his own mail, and that is what his own mail carries.
 *
 * `letter` stops after the contact line. It exists for surfaces where a marketing button
 * is the wrong register rather than a missing feature: a partner support queue that a
 * human reads inside a ticketing system, and a transactional note to a student who is
 * already enrolled and cannot be "converted" by an invitation to the free class.
 */
export type AliSignatureVariant = 'full' | 'letter';

/** The signature as plain text, newline separated, with no trailing newline. */
export function aliSignatureText(variant: AliSignatureVariant = 'full'): string {
  const lines: string[] = [
    ALI_IDENTITY.name,
    ALI_IDENTITY.title,
    ALI_IDENTITY.company,
    '',
    ...ALI_TAGLINE_LINES,
    '',
    ALI_CONTACT_LINE,
  ];
  if (variant === 'full') {
    for (const cta of ALI_CALLS_TO_ACTION) lines.push(`${cta.label}: ${cta.url}`);
  }
  return lines.join('\n');
}

/**
 * Markers that mean a body already carries a branded signature.
 *
 * Both separators and all THREE titles are accepted on READ: the approved one, the
 * pre-rename "AI Systems Architect", and "Forward Deployed Engineer" with no AI in it. A
 * body drafted before the rename, or by a surface this file has not reached yet, is still a
 * signed body; refusing to recognise it would make the style linter demand a second
 * signature and produce exactly the double sign-off it exists to prevent. Accepting a
 * retired title here is therefore not permission to write it.
 *
 * The AI-less form was added on 2026-12-11. Leaving it out is how the campaign signature in
 * aliPersonalOutreachService.ts kept the wrong title through two passes over this code: a
 * matcher that cannot see a stale title cannot report one.
 */
export const ALI_TITLE_PATTERN =
  /Managing Director\s*[|/-]\s*(?:Forward Deployed(?: AI)? Engineer|AI Systems Architect)/i;
