/**
 * enterpriseIntakeTicketBodies: the full description of every to-do the Enterprise Intake service creates (BT1.3).
 *
 *     "These tickets don't have any details. They should be detailed so the AI connecting to it can understand
 *      everything that's going on."  (Ali, 2026-12-04)
 *
 * Pure: builds TicketBody values for basecampTickets.createTicket (the kit-to-ladder shape: What, Why, Inputs, Facts,
 * Done when, How this closes). Nothing here talks to Basecamp.
 *
 * Data safety: an email is never pasted whole (subject, sender, date and the AI summary only, capped); signed links
 * and tokens are stripped (stripSignedLinks); text is ASCII-folded for Basecamp and escaped by the renderer.
 */
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import type { TicketBody } from '../ops/basecampTickets';
import { env } from '../../config/env';
import type { ChecklistStep } from './enterpriseIntakeChecklist';
import { ascii, stripSignedLinks } from './enterpriseIntakeText';


const CAP = 600;
/**
 * Safe one-line text for a body: no signed links, ASCII, capped, and no link syntax. The renderer turns
 * `[label](https://url)` into a real link, so square brackets in untrusted text (a company name off the public form,
 * an email subject, an AI summary of an inbound email) are folded to parentheses: only the links this module builds
 * itself (clientInputs) are clickable.
 */
export const clean = (v: unknown, cap = CAP): string => {
  const s = ascii(stripSignedLinks(String(v ?? ''))).replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
  return s.length > cap ? `${s.slice(0, cap - 3)}...` : s;
};

const site = () => String(env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/$/, '');
type IntakeRef = Pick<EnterpriseIntake, 'id' | 'company' | 'full_name' | 'email' | 'lead_id'>;

/** The links every intake to-do carries, so whoever opens it can reach everything about the client. */
export function clientInputs(i: IntakeRef): string[] {
  const out = [
    `[Enterprise client page for ${clean(i.company, 80) || 'this client'}](${site()}/admin/enterprise-clients/${i.id}): form answers, interview, research, pilot options, proposal, demo, account`,
    'This list\'s description: every form answer, word for word',
  ];
  if (i.lead_id) out.push(`[Lead record ${i.lead_id}](${site()}/admin/leads/${i.lead_id})`);
  out.push(`Client: ${clean(i.full_name, 80)} (${clean(i.email, 120)})`);
  return out;
}

const CLOSE_AI = 'The Enterprise Intake service closes this itself, and only after it attaches two PDFs made from HTML: a one-page visual and a document. If a render fails it stays open with a comment saying why, and the service retries (3 times, with backoff). Never close it without the two PDFs.';
const CLOSE_PERSON = 'Closes when the admin action on the Enterprise client page records it; the service then attaches the step\'s visual and document PDFs and closes it through the Basecamp ticket gate. If that close fails it says why in a comment and retries; to close it by hand, trash those comments and run node dist/scripts/backfillIntakeTicketDetails.js --close-step <intake id>:<step> in the backend container (it attaches the two PDFs and closes through the gate).';

/** What each checklist step means, in full. Keyed by ChecklistStep.key. */
const STEPS: Record<string, Omit<TicketBody, 'inputs' | 'howCloses'>> = {
  form: { what: 'Put the client\'s form answers and a link to their lead on this list.', why: 'Everyone working the client starts from what they told us, in their words.', doneWhen: ['The list description holds every form answer', 'The lead link works'] },
  interview: { what: 'Post the AI interview: the write-up grouped by topic, and the full transcript.', why: 'The interview is the richest record of the client\'s process and pain; every later step is drafted from it.', doneWhen: ['A comment on this list holds the write-up and the transcript'] },
  research: { what: 'Research the company (website, size, news, systems) and post the brief.', why: 'Pilot options and the proposal must fit the company as it really is.', doneWhen: ['The research brief is posted on this list', 'Draft pilot options exist on the Enterprise client page'] },
  options: { what: 'Assess fit (build, guide or train) and get 2 to 3 pilot options ready to send.', why: 'The client chooses a pilot from these; they set scope and price.', doneWhen: ['The options email is approved and sent from the Enterprise client page'] },
  meeting: { what: 'Book the scoping meeting with the client.', why: 'Scope and decision makers are settled live before a proposal.', doneWhen: ['A meeting is booked and its notes are posted on this list'] },
  proposal: { what: 'Draft the proposal from the write-up, the research and the meeting notes.', why: 'The proposal is what the client signs.', doneWhen: ['A proposal draft exists on the Enterprise client page'] },
  approve: { what: 'Ali approves the proposal and sends it.', why: 'Nothing priced goes to a client without Ali.', doneWhen: ['The proposal is marked sent on the Enterprise client page'] },
  follow: { what: 'Follow up every week until the client says yes or no.', why: 'Deals stall without a steady, human follow-up.', doneWhen: ['The client is marked signed or lost on the Enterprise client page'] },
  signed: { what: 'Signed: create the client\'s project and portal login.', why: 'The client moves from intake to delivery.', doneWhen: ['The client is marked signed', 'Their project and login exist'] },
};

export function checklistBody(i: IntakeRef, step: ChecklistStep): TicketBody {
  const s = STEPS[step.key];
  if (!s) throw new Error(`no ticket body for checklist step ${step.key}`);
  return {
    ...s,
    inputs: clientInputs(i),
    facts: [`Who does the work: ${step.who === 'AI' ? 'the AI (the Enterprise Intake service)' : step.who === 'Ali' ? 'Ali' : 'the Colaberry team'}`, `Due ${step.days} day(s) after the form arrived`],
    howCloses: step.who === 'AI' ? CLOSE_AI : CLOSE_PERSON,
  };
}

export interface TouchFacts { kind: 'email' | 'call'; at: Date; who: string; subject: string }

const central = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d) + ' CT';

/**
 * The body for a to-do made before tickets carried details (BT1.6 backfill): a "Next:" to-do from an email or call, or
 * one added by hand. Its source was never stored on the to-do, so the body says where to find it (the list's comments
 * around its creation time) instead of guessing.
 */
export function legacyTodoBody(i: IntakeRef, title: string, createdAt: Date | null): TicketBody {
  const isNext = /^Next:\s*/i.test(title);
  const step = clean(title.replace(/^Next:\s*/i, ''), 250) || 'the step named in this to-do\'s title';
  const when = createdAt ? central(createdAt) : 'an unknown time';
  return {
    what: step,
    why: isNext
      ? 'A client email or call implied this next step. It was created before tickets carried full details, so its source is in this list\'s comments, not copied here.'
      : 'This step was added to the client\'s intake list before tickets carried full details.',
    inputs: [
      isNext ? `Source: the comment on this list posted just before this to-do (around ${when}) holds the email or call and its AI summary` : `Created ${when}; the list's comments around then explain it`,
      ...clientInputs(i),
    ],
    facts: [`Created ${when}`, 'Details added on 2026-12-04 by the ticket-standard backfill'],
    doneWhen: [`The step is done: ${step}`, 'A comment here says what was done and when'],
    howCloses: 'A person closes it once done, through the Basecamp ticket gate: two PDFs (a one-page visual of what was done, and a document) attached first. From a session: write the two pages, then in the backend container run node dist/scripts/backfillIntakeTicketDetails.js --close-todo <this to-do id> <visual.html> <document.html>.',
  };
}

/** A "Next:" to-do made from one email or call: where it came from, what it said, what done looks like. */
export function nextTodoBody(i: IntakeRef, t: TouchFacts, s: { summary: string; next_step: string }): TicketBody {
  const source = t.kind === 'email'
    ? `Email ${clean(t.who, 120)}, ${central(t.at)}, subject "${clean(t.subject, 160) || '(no subject)'}"`
    : `Call ${clean(t.who, 120)}, ${central(t.at)}`;
  return {
    what: clean(s.next_step, 250),
    why: `The client's ${t.kind} implies this next step. AI summary: ${clean(s.summary)}`,
    inputs: [`Source: ${source}. The comment posted on this list just before this to-do holds the summary.`, ...clientInputs(i)],
    facts: ['Made by the Enterprise Intake sync from the Colaberry work mailbox or the lead\'s calls; the full message stays in the mailbox and is never copied here'],
    doneWhen: [`The step is done: ${clean(s.next_step, 250)}`, 'A comment here says what was done and when'],
    howCloses: 'A person closes it once done, through the Basecamp ticket gate: two PDFs (a one-page visual of what was done, and a document) attached first. From a session: write the two pages, then in the backend container run node dist/scripts/backfillIntakeTicketDetails.js --close-todo <this to-do id> <visual.html> <document.html>.',
  };
}
