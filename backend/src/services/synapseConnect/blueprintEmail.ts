import { statesRoiFigure } from '../enterpriseIntake/enterpriseIntakeRoi';

/**
 * The one email Get my AI Blueprint sends (SC4.4, kit PC-10): the private link and nothing else. M0 C2 keeps every
 * return figure out of email, so the body never carries a dollar amount, hours, a percent or a workday count; the
 * visitor opens the link to see them, where returnModel computes them beside the inputs that produced them.
 *
 * Plain text only. sendFirstContactAsAli appends Ali's signature and renders the HTML part from this text, and its
 * style lint refuses a body that names him twice, so neither the subject nor the body names him here.
 *
 * assertLinkOnly is the guard, run on every build: the intake's own figure check (a percent or a number of hours) plus
 * dollar amounts and "workdays". A title that ever carried a figure would throw ContractViolation rather than send it.
 */
export const BLUEPRINT_SUBJECT = 'Your AI Blueprint';

export interface BlueprintEmailInput { name: string; title: string; url: string }
export interface BlueprintEmail { subject: string; body: string }

export class BlueprintEmailFigureError extends Error {
  readonly errorClass = 'ContractViolation';
  constructor() {
    super('The blueprint email would state a figure');
    this.name = 'BlueprintEmailFigureError';
  }
}

const MONEY = /\$\s?\d/;
const WORKDAYS = /\b\d[\d,.]*\s*work ?days?\b/i;

/** True when copy (with the link removed, since a token can hold digits) states any return figure. */
export function statesFigure(text: string, url: string): boolean {
  const copy = text.split(url).join('');
  return statesRoiFigure(copy) || MONEY.test(copy) || WORKDAYS.test(copy);
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || 'there';

export function buildBlueprintEmail(input: BlueprintEmailInput): BlueprintEmail {
  const body = [
    `Hi ${firstName(input.name)},`,
    '',
    `Here is the AI Blueprint you saved for "${input.title}":`,
    input.url,
    '',
    'The link is private to you. Open it any time to see the numbers again and change them.',
    '',
    'If you want to talk it through, reply to this email.',
  ].join('\n');
  const email = { subject: BLUEPRINT_SUBJECT, body };
  if (statesFigure(`${email.subject}\n${email.body}`, input.url)) throw new BlueprintEmailFigureError();
  return email;
}
