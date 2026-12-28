import type { BlueprintEmailState, BlueprintInputs } from '../../services/aliCardApi';

/**
 * SC4.4 Get my AI Blueprint, the pure rules behind the save panel and the saved page. Email is optional for the link
 * and required for the email (kit PC-10), and a name goes with an email (the lead needs one).
 */
export const SAVE_LINE = 'Save this blueprint to a private link. Add your email and we will send you the link, nothing else.';
export const NAME_NEEDED = 'Add your name to send the email.';
export const EMAIL_LINES: Record<BlueprintEmailState, string | null> = {
  none: null,
  sent: 'We sent the link to your email.',
  not_sent: 'The email did not go through. Your link works; try again to resend it.',
};

/** null when the details can be sent; otherwise what to fix. The server checks the email's format. */
export function detailsProblem(name: string, email: string): string | null {
  return email.trim() !== '' && name.trim() === '' ? NAME_NEEDED : null;
}

/** Only the fields that carry something, so a blank email is no email. */
export function detailsOf(name: string, email: string): { name?: string; email?: string } {
  return { ...(name.trim() ? { name: name.trim() } : {}), ...(email.trim() ? { email: email.trim() } : {}) };
}

export const sameInputs = (a: BlueprintInputs, b: BlueprintInputs): boolean =>
  a.perWeek === b.perWeek && a.minutesEach === b.minutesEach && a.hourlyRate === b.hourlyRate && a.recovery === b.recovery;

/** "January 12, 2027", the date in Central time (the server stores UTC). '' for a value that is not a date. */
export function untilLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'long', day: 'numeric' });
}

/** The full link to show and copy: the page's own origin plus the server's path. */
export const fullLink = (origin: string, path: string): string => `${origin.replace(/\/+$/, '')}${path}`;

/** A token the server could have issued (24 random bytes, base64url). Anything else skips the request. */
export const isBlueprintToken = (token: string | undefined): token is string => typeof token === 'string' && /^[A-Za-z0-9_-]{32}$/.test(token);
