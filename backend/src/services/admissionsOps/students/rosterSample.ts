/**
 * The Students sample (AO4.1): the kit demo's ten invented people (docs/admissions-ops/demo/Students.html, sanitized
 * for this public repo), `sample: true`, so the screen says so on every view. Release 3 reads the roster from the
 * systems. Deterministic: every time is relative to `now`. Each status cell names the system that states it, exactly
 * as each system would; nothing here is computed from another status.
 */
import { StudentsPayload, type StatusCell, type StudentRow } from './studentsSchema';

const daysAgo = (now: Date, d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
type Cell = [value: string, detail: string | null, source: StatusCell['source'], ageDays: number | null];
type Spec = Omit<StudentRow, 'academic' | 'contract' | 'financial' | 'placement' | 'last_contact'> & {
  a: Cell; c: Cell; f: Cell; p: Cell; contact: [summary: string, ageDays: number, source: NonNullable<StatusCell['source']>] | null;
};
const NA: Cell = ['Not applicable', null, null, null];

const SPECS: Spec[] = [
  { ref: 'sample-renee-okafor', name: 'Renee Okafor', program: 'Data Analytics graduate, IPBC', cohort: 'IPBC', payment_plan: 'TFC', priority: 'high',
    a: ['Active in IPBC', null, 'app_colaberry', 2], c: ['Cancelled', 'TFC, cancelled on record', 'tfc', 30], f: ['Pending verification', null, 'paysimple', 3], p: ['Not placed', null, 'app_colaberry', 2],
    contact: ['Email, unanswered', 17, 'gmail'], needs_attention: 'Contract and academics disagree' },
  { ref: 'sample-marcus-bell', name: 'Marcus Bell', program: 'AI Systems Architect', cohort: null, payment_plan: 'AI annual', priority: 'high',
    a: ['Not activated', 'No cohort yet', 'app_colaberry', 1], c: ['AI annual', null, 'app_colaberry', 5], f: ['Paid', 'Annual membership', 'paysimple', 5], p: NA,
    contact: ['Receipt', 5, 'gmail'], needs_attention: 'Paid, no access' },
  { ref: 'sample-dana-whitfield', name: 'Dana Whitfield', program: 'AI Systems Architect', cohort: 'October', payment_plan: 'AI monthly', priority: 'high',
    a: ['Active, 38%', null, 'app_colaberry', 1], c: ['AI monthly', null, 'app_colaberry', 40], f: ['Payment failed twice', null, 'paysimple', 3], p: NA,
    contact: ['Text', 9, 'ghl'], needs_attention: 'Payment failure' },
  { ref: 'sample-hannah-cole', name: 'Hannah Cole', program: 'AI Systems Architect', cohort: 'October', payment_plan: 'AI monthly', priority: 'high',
    a: ['Active, 61%', null, 'app_colaberry', 1], c: ['AI monthly', null, 'app_colaberry', 40], f: ['Refund requested', null, 'paysimple', 6], p: NA,
    contact: ['Email', 6, 'gmail'], needs_attention: 'Refund request' },
  { ref: 'sample-kevin-zhou', name: 'Kevin Zhou', program: 'Data Analytics, workforce funded', cohort: 'Legacy', payment_plan: 'Workforce funded', priority: 'normal',
    a: ['Active, 72%', null, 'app_colaberry', 1], c: ['Workforce funded', null, 'sheets', 20], f: ['Invoice outstanding', null, 'sheets', 4], p: ['Not placed', null, 'app_colaberry', 1],
    contact: ['Counselor email', 4, 'gmail'], needs_attention: 'Agency request' },
  { ref: 'sample-priya-nair', name: 'Priya Nair', program: 'AI Systems Architect', cohort: 'November', payment_plan: 'AI annual', priority: 'normal',
    a: ['Not started', null, 'app_colaberry', 1], c: ['AI annual', null, 'app_colaberry', 13], f: ['Paid in full', null, 'paysimple', 13], p: NA,
    contact: ['Welcome email', 13, 'gmail'], needs_attention: 'Inactive 11 days' },
  { ref: 'sample-luis-ortega', name: 'Luis Ortega', program: 'Data Analytics', cohort: 'Legacy', payment_plan: 'Flex', priority: 'normal',
    a: ['Behind, 54%', null, 'app_colaberry', 1], c: ['Flex, active', null, 'app_colaberry', 60], f: ['Current', null, 'paysimple', 8], p: ['Not placed', null, 'app_colaberry', 1],
    contact: ['Call', 8, 'ghl'], needs_attention: 'Behind schedule' },
  { ref: 'sample-sofia-reyes', name: 'Sofia Reyes', program: 'AI registrant (Explorer)', cohort: null, payment_plan: 'None', priority: 'normal',
    a: ['Not enrolled', null, 'app_colaberry', 1], c: ['None', null, 'app_colaberry', 10], f: ['Unpaid', null, 'paysimple', 10], p: NA,
    contact: ['Open House', 10, 'ghl'], needs_attention: 'Follow-up due' },
  { ref: 'sample-tobias-grant', name: 'Tobias Grant', program: 'IPBC', cohort: 'IPBC', payment_plan: 'TFC', priority: 'none',
    a: ['Active', null, 'app_colaberry', 1], c: ['Withdrawn', 'By Colaberry, at his request', 'tfc', 20], f: ['Settled, prorated', null, 'tfc', 20], p: ['Not placed', null, 'app_colaberry', 1],
    contact: ['Email', 20, 'gmail'], needs_attention: null },
  { ref: 'sample-amara-diallo', name: 'Amara Diallo', program: 'Data Analytics graduate', cohort: 'Spring', payment_plan: 'Paid in full', priority: 'none',
    a: ['Completed', null, 'app_colaberry', 30], c: ['Completed', null, 'tfc', 30], f: ['Paid in full', null, 'paysimple', 60], p: ['Placed', 'October 2026', 'app_colaberry', 30],
    contact: ['Email', 32, 'gmail'], needs_attention: null },
];

export function buildStudentsSample(now: Date): StudentsPayload {
  const cell = ([value, detail, source, age]: Cell): StatusCell => ({ value, detail, source, as_of: age === null ? null : daysAgo(now, age) });
  const rows = SPECS.map(({ a, c, f, p, contact, ...rest }): StudentRow => ({
    ...rest, academic: cell(a), contract: cell(c), financial: cell(f), placement: cell(p),
    last_contact: contact ? { summary: contact[0], at: daysAgo(now, contact[1]), source: contact[2] } : null,
  }));
  return { sample: true, generated_at: now.toISOString(), rows };
}
