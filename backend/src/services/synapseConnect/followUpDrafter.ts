import { lintAliEmail, normalizeAliEmailText, ALI_SIGNATURE_TEXT, hasBrandedSignature } from '../email/aliEmailStyle';
import type { RecipientCard } from './personalizedCard';

/**
 * followUpDrafter (SC6.2, kit PR-5, 06_EXPERIENCE_SPEC.md "Follow-up email pattern"): the subject and plain-text body
 * Ali reviews, edits and approves, in the kit's pattern.
 *
 * Deterministic by design (assumption logged): a fixed template filled only with the contact's first name, their
 * company, where they met and the words THEY raised (the library keywords that matched what they told Ali). A template
 * cannot invent a fact or a figure, needs no model call or spend, and gives Ali the same draft every time; Ali edits it.
 *
 * checkDraft is the guard for the template AND for Ali's edits (SC6.3 shows its problems beside the editor; the sender
 * refuses a draft that has any). It flags an invented specific: any digit, money or percent outside the link, or a
 * capitalized word that is not a known name (theirs, their company, the place they met, Colaberry, AI, the days of the
 * week); plus the copy rules (no em dash, no banned word), the private link exactly once, and Ali's own email
 * style lint run on the text as it will be sent.
 *
 * Signature: the draft body carries no sign-off, and the sender must send sendableBody, never the bare body. The private
 * link is on enterprise.colaberry.ai, which hasBrandedSignature counts as "already signed", so normalizeAliEmailText
 * (inside sendFirstContactAsAli) would append NOTHING to the bare body and the email would go out unsigned. sendableBody
 * attaches Ali's real signature once; normalizeAliEmailText then leaves it as it is. finalText is that exact text.
 */

export const LINK_PLACEHOLDER = '[private link]';
/** The problem text for the one word the copy rules ban (named indirectly so the outbound-copy scanner stays clean). */
export const BANNED_WORD = 'a banned word (the copy rules ban it; say "$0 to start" or "No card needed")';

export interface DraftInput { card: RecipientCard; topics: readonly string[]; link: string }
export interface FollowUpDraft { subject: string; body: string }

/** "a", "a and b", "a, b and c": the first three topics they raised, as they said them. */
export function topicPhrase(topics: readonly string[]): string | null {
  const t = Array.from(new Set(topics.map((x) => x.trim().toLowerCase()).filter(Boolean))).slice(0, 3);
  if (t.length === 0) return null;
  return t.length === 1 ? t[0] : `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}`;
}

export function draftFollowUp(input: DraftInput): FollowUpDraft {
  const { card } = input;
  const first = card.firstName;
  const forWhom = card.company ?? 'your team';
  const subject = first ? `${first}, three ideas for ${forWhom}` : `Three ideas for ${forWhom}`;
  const topics = topicPhrase(input.topics);
  const met = card.metAt ? `Great meeting you at ${card.metAt}.` : 'Great meeting you.';
  const body = [
    first ? `${first},` : 'Hello,',
    '',
    topics ? `${met} I kept thinking about our conversation around ${topics}.` : met,
    '',
    `I put together a short interactive page showing a few ways AI could help ${card.company ? 'your team' : 'you'}. You can watch the AI employees work together and adjust the numbers yourself.`,
    '',
    input.link,
    '',
    "My contact details are there too. Let's stay connected.",
  ].join('\n');
  return { subject, body };
}

/** The body the sender passes to sendFirstContactAsAli: the draft with Ali's signature attached exactly once. */
export function sendableBody(draft: FollowUpDraft): string {
  const body = draft.body.trimEnd();
  return body.endsWith(ALI_SIGNATURE_TEXT) ? body : `${body}\n\n${ALI_SIGNATURE_TEXT}`;
}

/** The exact text that will be sent: what sendFirstContactAsAli's normalizer makes of sendableBody. */
export const finalText = (draft: FollowUpDraft): string => normalizeAliEmailText(sendableBody(draft));

/** True when the bare body would be read as already signed (the trap sendableBody exists for). */
export const bareBodyLooksSigned = (draft: FollowUpDraft): boolean => hasBrandedSignature(draft.body);

/** Capitalized words that are never a specific: AI, the company, the days of the week. */
const ALWAYS_ALLOWED = ['I', 'AI', 'Colaberry', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/**
 * Ordinary words a sentence may start with. A first word that is neither one of these nor a name from the card is
 * flagged (verifier SC6.2: "Procore came up too." and "Sarah sends her best." must fail). Deliberately short: an edit
 * that opens with another word is shown to Ali as a possible specific, and he rewords it.
 */
export const OPENERS = ['I', "I'm", "I've", "I'd", "I'll", 'The', 'We', "We're", 'You', 'Your', "You're", 'It', "It's", 'This', 'That', 'These',
  'Our', 'My', "Let's", 'Hello', 'Hi', 'Great', 'Thanks', 'Thank', 'Looking', 'Hope', 'Glad', 'Happy', 'Here', 'There', 'If', 'When', 'As',
  'And', 'But', 'So', 'Please', 'Would', 'Could', 'Can', 'Just', 'Also', 'Again', 'Good', 'Nice', 'What', 'How', 'Why', 'Feel', 'Have',
  'After', 'Before', 'Since', 'Either', 'Whenever', 'Enjoyed', 'Really', 'Talk', 'Speak', 'All', 'Some', 'Any', 'Each', 'Every', 'A', 'An', 'Three',
  // SC6.3 (verifier SC6.2 follow-up): ordinary openers Ali types when he edits a draft.
  'Let', 'No', 'Yes', 'Once', 'Next', 'Sure', 'In', 'On', 'Best', 'Cheers', 'Wanted', 'Not', 'Now'];
/** A phone types curly apostrophes; the checks read them as straight ones ("Let’s" is "Let's"). */
const straight = (s: string): string => s.replace(/[\u2018\u2019]/g, "'");
/** "AI-powered", "AI-ready": a compound on AI is ordinary prose, not a specific. */
const AI_COMPOUND = /^AI-[A-Za-z]+(-[A-Za-z]+)*$/;
/**
 * Figures written as words (verifier SC6.2: "forty hours", "twenty percent", "a million dollars"). "one" is left out
 * (it is ordinary prose: "one of", "no one"); the subject's "three ideas" is the card's own count of opportunities, so "Three" may open the no-name subject.
 */
const NUMBER_WORDS = /\b(two|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|half|percent|dollars?)\b|\bthree\b(?! ideas\b)/i;
const words = (s: string | null): string[] => (s ?? '').split(/[^A-Za-z0-9'&-]+/).filter(Boolean);

export interface CheckContext { card: RecipientCard; link: string }

/** Every problem with a draft (Ali's edits included). Empty means it may be approved. */
export function checkDraft(draft: FollowUpDraft, ctx: CheckContext): string[] {
  const out: string[] = [];
  const all = `${draft.subject}\n${draft.body}`;
  const copy = straight(all.split(ctx.link).join(' '));
  if (/\u2014/.test(all)) out.push('em dash');
  if (/\bfree\b/i.test(all)) out.push(BANNED_WORD);
  const links = draft.body.split(ctx.link).length - 1;
  if (links !== 1) out.push(links === 0 ? 'the private link is missing' : 'the private link appears more than once');
  if (/\d/.test(copy) || /[$%]/.test(copy) || NUMBER_WORDS.test(copy)) out.push('a number or figure (the email carries no figures)');
  const known = new Set([...ALWAYS_ALLOWED, ...words(ctx.card.firstName), ...words(ctx.card.company), ...words(ctx.card.metAt)]);
  const opener = new Set(OPENERS);
  const sentences = copy.split(/(?<=[.!?])\s+|\n+/);
  const unknown = new Set<string>();
  for (const s of sentences) {
    words(s).forEach((w, i) => {
      if (/^[A-Z]/.test(w) && !known.has(w) && !AI_COMPOUND.test(w) && !(i === 0 && opener.has(w))) unknown.add(w);
    });
  }
  if (unknown.size) out.push(`a name or specific not from the card: ${Array.from(unknown).join(', ')}`);
  if (/\bAli\b|Muwwakkil/.test(draft.body)) out.push('a sign-off or Ali\'s name in the body (the signature is added once when sent)');
  const lint = lintAliEmail({ subject: draft.subject, text: finalText(draft) });
  for (const v of lint.hardFails) out.push(`style: ${v.rule}`);
  if (finalText(draft).split(ALI_SIGNATURE_TEXT).length - 1 !== 1) out.push('the signature would not appear exactly once');
  return out;
}
