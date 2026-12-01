import { AGENT_NAME } from '../agentConfig';
import type { ScreenId } from '../screens';

/**
 * The guided tour as data (AO11.2): a welcome, all 16 screens, and a finish. Screens are in the same order as the PDF
 * guide (AO11.1), so "Screen 4" means the same thing in both.
 *
 * Each thing to try names the `data-testid` values it points at, first match wins: a list that is empty today renders
 * its "none" element instead, so the second name covers that. tourStops.test.ts checks every name against the source
 * of its own screen, so a renamed element fails a test instead of leaving the tour pointing at nothing.
 *
 * `save` marks a step that stores something. The tour only ever points: it never presses a button on a screen.
 */
export type TryKind = 'look' | 'save';
export interface TryStep { kind: TryKind; text: string; targets: readonly string[] }
export interface TourStop {
  id: string;
  /** Absent on the welcome and the finish, which belong to no screen. */
  screen?: ScreenId;
  /** The student to open on Student 360. Always the sample student. */
  ref?: string;
  title: string;
  about: string;
  tries: readonly TryStep[];
  expect?: string;
  later?: string;
  /** Loading this screen can save records, so Next never opens it. The person opens it with a button that says so. */
  openWarning?: string;
}

/** The invented student on the sample roster. The tour never opens a real student. */
export const SAMPLE_STUDENT = 'sample-renee-okafor';
/** The Basecamp group where improvement tickets go. */
export const TICKETS_URL = 'https://app.basecamp.com/3945211/buckets/47502609/todolists/10560446081';

const look = (text: string, ...targets: string[]): TryStep => ({ kind: 'look', text, targets });
const save = (text: string, ...targets: string[]): TryStep => ({ kind: 'save', text, targets });

export const TOUR_STOPS: readonly TourStop[] = [
  { id: 'welcome', title: 'Welcome to the tour',
    about: 'This tour takes you through all 16 screens. Press Next to move, or choose a screen from the list and press Go. Show me points to the part you are reading about. The tour never presses buttons on a screen for you.',
    tries: [],
    expect: 'This is the live system. Share your screen only on Student 360, with the sample student, and stop sharing before you move on. In your first session, do only the Look only steps on screens 1 to 3.' },
  { id: 'today', screen: 'today', title: 'Today', about: 'Your start page: what needs attention, and where each item came from.',
    tries: [look('Click Everything, then each section filter.', 'today-lens-all'), look('Click the button on one item. Then press Back to this screen.', 'today-queue', 'today-queue-empty')],
    expect: 'The list narrows. Each item shows its sources, and its button opens the student or the right screen.', later: 'Sort the day and explain each item.' },
  { id: 'students', screen: 'students', title: 'Students and search', about: 'Find a student. The list is sample data, but search and Possible duplicates can show real records.',
    tries: [look('Try the filters and Needs attention only.', 'students-filters'), look('Search a name in Find a student. This searches real records.', 'ops-search-input'), save('Name your filters and press Save. Delete removes the view.', 'view-name')],
    expect: 'Search shows live matches and names any system it could not search.', later: 'Find the right person.' },
  { id: 'student360', screen: 'student360', ref: SAMPLE_STUDENT, title: 'Student 360', about: 'One student, four separate statuses and one history. This is the sample student, Renee Okafor.',
    tries: [look('Read the four status cards and their sources.', 'student360-cards'), look('Click each History filter.', 'history-filter-all'),
      save('For a real student, this card also has Find in other systems. It can save links and review items. The sample student does not have it.', 'identity-anchor')],
    expect: 'Academic, contract, financial and placement status stay separate. If you are sharing your screen, stop before you move to another screen.', later: 'Gather the history and point out conflicts.' },
  { id: 'support', screen: 'support', title: 'Support', about: 'Open tickets, Zendesk tickets, and people who paid but have no access.',
    openWarning: 'Loading Support can save student links and review items. Skip it in your first session: press Next.',
    tries: [look('Read the Zendesk card. Click a ticket number to open it in Zendesk (you need your own Zendesk sign-in).', 'support-zendesk', 'ops-support')],
    expect: 'Linked requesters show a student link. A different email address will not link automatically.', later: 'Check payment, enrollment and access before a reply.' },
  { id: 'admissions', screen: 'admissions', title: 'Admissions', about: 'Counts, follow-ups due, Open House and the sales pipeline.',
    tries: [look('Find the source and time on each count card.', 'admissions-counts'), look('Read the sales pipeline numbers. Do not edit anything on the Pipeline page.', 'admissions-pipeline')],
    expect: 'Each number says where it came from. Nothing can be edited on this screen.', later: 'Spot overdue follow-ups.' },
  { id: 'academics', screen: 'academics', title: 'Academics', about: 'Cohorts, completion, and students who may need a nudge.',
    tries: [look('Read each section.', 'academics-cohorts', 'cohorts-none'), look('Read what this screen does not read yet.', 'academics-not-read')],
    expect: 'An empty section says so in words.', later: 'Suggest who needs a nudge, and why.' },
  { id: 'payments', screen: 'payments', title: 'Payments', about: 'Compares what different systems say about payments.',
    tries: [look('Read the Reconciliation table.', 'payments-checks'), look('Look for failed recurring payments.', 'payments-failures', 'failures-none')],
    expect: 'Results say Matches, Mismatch, Not checked or Could not check. It changes no payments.', later: 'Find mismatches. Money actions always need leadership approval.' },
  { id: 'tfcAudit', screen: 'tfcAudit', title: 'TFC audit', about: 'Audits TFC accounts from the CSV export you upload.',
    tries: [look('Read the screen and any exceptions.', 'tfc-exceptions', 'tfc-empty'), save('Upload a real TFC export with its date. Never upload a made-up file.', 'tfc-upload')],
    expect: 'It shows how many accounts were stored. The same file again adds nothing.', later: 'Group the exceptions for a person to review.' },
  { id: 'communications', screen: 'communications', title: 'Communications', about: 'Read conversations and prepare a draft.',
    tries: [look('Click Unanswered and open a person.', 'comms-inbox', 'comms-empty'), look('With a person open, write a draft and press Check before sending.', 'comms-draft', 'comms-pick'),
      save('Send to Approvals puts the draft in the queue.', 'comms-queue', 'comms-pick')],
    expect: 'After Send to Approvals it says "Waiting in Approvals. Nothing was sent." The message is not sent.', later: 'Draft a reply for approval.' },
  { id: 'compliance', screen: 'compliance', title: 'Compliance', about: 'Agency requests, unpaid invoices, missing documents and letters.',
    tries: [look('Read the open requests, invoices and missing documents.', 'compliance-tiles'), save('Log the request: only for a real request.', 'request-form')],
    expect: 'The same request again adds nothing.', later: 'Track deadlines and prepare letters from records.' },
  { id: 'reports', screen: 'reports', title: 'Reports', about: 'Builds the daily, weekly and monthly figures.',
    tries: [look('See which reports need a system that is not connected.', 'reports-table'), save('Press Weekly on a row to build that report. Press it again to rebuild it.', 'reports-table')],
    expect: 'Each figure shows this period, the change and its source.', later: 'Explain what changed.' },
  { id: 'weeklyReport', screen: 'weeklyReport', title: 'Weekly Opportunity Report', about: 'The weekly report for leadership.',
    tries: [look('Read each section and its sources.', 'weekly-counts'), save('Send to leadership for approval: only for the real weekly report.', 'weekly-send')],
    expect: 'After you send it for approval, it waits in Approvals. No email goes out.', later: 'Prepare the report for review.' },
  { id: 'approvals', screen: 'approvals', title: 'Approvals', about: 'Where prepared work waits for a person to decide.',
    tries: [look('Click Waiting, Approved and Held.', 'approvals-tab-open'), save('Approve or hold an item: only if the decision is yours to make.', 'approvals-list', 'approvals-why')],
    expect: 'Approving records the decision. Nothing is sent, and a person still does the work.', later: 'Nothing here: the agent can never approve.' },
  { id: 'knowledge', screen: 'knowledge', title: 'Knowledge', about: 'Approved policies and templates, with their version history.',
    tries: [look('Ask a policy question and press Look it up.', 'knowledge-search'), save('Add a document, or save a new version: only for real, approved content.', 'knowledge-add')],
    expect: 'You get an approved document, or a clear answer that it is not known.', later: 'Answer from approved policy only.' },
  { id: 'agent', screen: 'agent', title: `Ask ${AGENT_NAME}`, about: `What ${AGENT_NAME} may do, and what it has done. It is not connected to an agent yet.`,
    tries: [look('Read what you can ask.', 'workspace-library'), look('Read the five levels.', 'workspace-levels'), look('Check which mode you are in.', 'workspace-mode')],
    expect: 'It starts in Answer mode.', later: 'This is where you will see its work and limits.' },
  { id: 'setup', screen: 'setup', title: 'Setup', about: `Connected systems, ${AGENT_NAME} controls and the audit log.`,
    tries: [look('Read the status of each system.', 'setup-systems'), look('Read the audit log.', 'audit-table', 'audit-empty'),
      save('Check now updates the saved status of each system. Leave the other settings alone for this test.', 'setup-check')],
    expect: 'Each system shows its status, or says Not connected.', later: 'Nothing here: people control the settings.' },
  { id: 'finish', title: 'Found something? Create a ticket',
    about: 'Create a Basecamp ticket for each improvement: what you did, what happened, what should happen, and how you will test it. Give it one owner and a due date. Never include student names, emails or payment details.',
    tries: [look('If something is broken, use Report a problem and create a ticket too.', 'report-problem-open')],
    expect: 'When the change is ready, repeat your test. If it works, comment "Tested, works" with the date. If not, say what happened and keep the ticket open.' },
];

/** "Screen 4 of 16", or null for the welcome and the finish. */
export function screenNumber(i: number): { n: number; of: number } | null {
  if (!TOUR_STOPS[i]?.screen) return null;
  return { n: TOUR_STOPS.slice(0, i + 1).filter((s) => s.screen).length, of: TOUR_STOPS.filter((s) => s.screen).length };
}
