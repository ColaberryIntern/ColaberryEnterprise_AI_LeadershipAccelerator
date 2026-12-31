import { EnterpriseLead, toLeadPayload } from '../../../models/EnterpriseLead';
import { getUTMParams } from '../../../services/utmService';
import { phoneProblem } from '../../../utils/phone';

/**
 * The /book e-book request: what the form sends and whether the file is there. Moved unchanged
 * from BookV2.tsx in the v6 port (WS2.8); only the markup around it changed.
 *
 * THE E-BOOK IS GIVEN FOR A FORM (Ali, 2026-11-17): "We can give them a free electronic copy but
 * not the paperback. Make them fill out a form for it and it should go in as a Trust before
 * Intelligence brand lead." The form posts to the same `/api/leads` endpoint as every other public
 * form, with `source: 'trustbeforeintelligence'`, the string `leadSourceGroups` files under "Trust
 * Before Intelligence" and `leadService` keeps out of the warm-call campaign. On success the card
 * turns into the download. Nothing is emailed. The paperback is not offered. The page never uses
 * the word "free" (site copy rule).
 *
 * A known limit: `createLead` returns the existing row for an email it already has, so a person
 * who is already a lead keeps their first source.
 *
 * PHONE IS REQUIRED (PH1, Ali 2026-11-19: every public signup/lead form requires a phone number).
 * The call/text box beside it is always shown, unticked and optional.
 */

/** The `leads.source` string for the Trust Before Intelligence brand (leadSourceGroups). */
export const EBOOK_LEAD_SOURCE = 'trustbeforeintelligence';
export const EBOOK_FORM_TYPE = 'book_ebook_request';
/** Served from frontend/public. Not under /book/, which would shadow the route in nginx. */
export const EBOOK_URL = '/site-v2/book/trust-before-intelligence.pdf';

export interface EbookFields {
  fullName: string;
  email: string;
  company: string;
  role: string;
  consentContact: boolean;
  phone: string;
  phoneConsent: boolean;
}

export const EMPTY_EBOOK: EbookFields = {
  fullName: '',
  email: '',
  company: '',
  role: '',
  consentContact: false,
  phone: '',
  phoneConsent: false,
};

/** The lead the form sends. Exported so the test can pin the brand source without a DOM. */
export function ebookLeadPayload(f: EbookFields, pageUrl: string): Record<string, unknown> {
  const lead: EnterpriseLead = {
    fullName: f.fullName.trim(),
    email: f.email.trim(),
    company: f.company.trim() || undefined,
    title: f.role.trim() || undefined,
    phone: f.phone.trim(),
    phoneConsent: f.phoneConsent,
    message: 'Asked for the Trust Before Intelligence e-book on enterprise.colaberry.ai/book.',
    consentContact: f.consentContact,
    formType: EBOOK_FORM_TYPE,
    ...getUTMParams(),
    pageOrigin: pageUrl,
  };
  return { ...toLeadPayload(lead), source: EBOOK_LEAD_SOURCE };
}

/** Field name -> the reason it cannot be sent. Empty when the form may be sent. Same rules and words as before. */
export function ebookProblems(f: EbookFields): Record<string, string> {
  const next: Record<string, string> = {};
  if (!f.fullName.trim()) next.fullName = 'Please tell us your name';
  if (!f.email.trim()) next.email = 'Please give us a work email';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) next.email = 'That does not look like an email address';
  const phoneError = phoneProblem(f.phone);
  if (phoneError) next.phone = phoneError;
  if (!f.consentContact) next.consentContact = 'You must agree to be contacted';
  return next;
}

/**
 * Is the e-book file actually being served? (2026-11-17)
 *
 * THE FORM WAS MERGED BEFORE THE PDF EXISTED, and every deploy ships main whole, so the page asks
 * the server instead of trusting the code. nginx answers a missing file with the app's index.html
 * and a 200, so "200" proves nothing; only a PDF content type does. Until the file is there the
 * card says the e-book is coming and shows no form, so no one gives their details for a download
 * that would fail. Once the PDF is added the form appears with no code change.
 */
export async function ebookIsServed(url: string = EBOOK_URL): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return res.ok && /application\/pdf/i.test(res.headers.get('content-type') || '');
  } catch {
    return false;
  }
}
