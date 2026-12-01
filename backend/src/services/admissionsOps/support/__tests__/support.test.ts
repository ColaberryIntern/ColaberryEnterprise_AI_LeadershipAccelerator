// AO7.1 the paid-without-access check: it names which of the three steps failed and its source; all three passing
// says the records are fine; a source down is "could not check", never a guess. The Support overview lists the open
// tickets about a student with the check on each, shows Zendesk as not connected, and carries the existing-ticket rule.
import fs from 'fs';
import path from 'path';
import { checkAccess } from '../accessCheck';
import { assembleSupport, healthOf, SUPPORT_RULE, zendeskBlock } from '../supportOverview';
import type { AccessRow, TicketRow } from '../supportQueries';
import type { SystemFreshness } from '../../sources/freshness';

const row = (over: Partial<AccessRow> = {}): AccessRow => ({ enrollment_id: 'e-1', full_name: 'Marcus Bell', payment_status: 'paid', status: 'active', portal_enabled: false,
  paysimple_charge: true, comp: false, ...over });
const OK = { paysimple: 'ok', app_colaberry: 'ok' };
const states = (c: ReturnType<typeof checkAccess>) => c.steps.map((s) => `${s.step}:${s.state}`);

describe('AO7.1 the check names which step failed and its source', () => {
  it('payment fails when not paid, or marked paid with no PaySimple charge (a comp says so); later steps are not reached', () => {
    const notPaid = checkAccess(row({ payment_status: 'pending' }), OK);
    expect(notPaid).toMatchObject({ result: 'failed', first_failed: 'payment', resolution: 'Confirm the payment before granting access; do not reply with login steps yet' });
    expect(notPaid.steps[0]).toEqual({ step: 'payment', label: 'Payment', source: 'paysimple', state: 'failed', detail: 'Not paid: the payment status is pending.' });
    expect(states(notPaid)).toEqual(['payment:failed', 'enrollment:not_reached', 'activation:not_reached']);
    expect(checkAccess(row({ paysimple_charge: false, comp: true }), OK).steps[0].detail).toBe('Marked paid on a comp; there is no PaySimple charge. Confirm the comp was approved.');
    expect(checkAccess(row({ paysimple_charge: false }), OK).steps[0].detail).toMatch(/^Marked paid, but there is no PaySimple charge on file/);
  });
  it('enrollment fails on a withdrawn or suspended registration, or none; its source is app.colaberry', () => {
    for (const status of ['withdrawn', 'suspended', null]) {
      const c = checkAccess(row({ status }), OK);
      expect(c).toMatchObject({ result: 'failed', first_failed: 'enrollment', resolution: 'Fix the registration in app.colaberry, then activate' });
      expect(c.steps[1]).toMatchObject({ source: 'app_colaberry', state: 'failed' });
      expect(states(c)).toEqual(['payment:passed', 'enrollment:failed', 'activation:not_reached']);
    }
    expect(checkAccess(row({ status: 'completed', portal_enabled: true }), OK).result).toBe('all_passed');
  });
  it('activation fails when access was never granted', () => {
    const c = checkAccess(row(), OK);
    expect(c).toMatchObject({ result: 'failed', first_failed: 'activation', resolution: 'Activate, then reply with login steps on the existing ticket' });
    expect(c.steps[2]).toEqual({ step: 'activation', label: 'Activation', source: 'app_colaberry', state: 'failed', detail: 'Portal access was never granted.' });
  });
  it('all three pass: the records are fine, reply on the existing ticket', () => {
    const c = checkAccess(row({ portal_enabled: true }), OK);
    expect(c).toMatchObject({ result: 'all_passed', first_failed: null, resolution: 'The records are fine: reply on the existing ticket with login steps' });
    expect(states(c)).toEqual(['payment:passed', 'enrollment:passed', 'activation:passed']);
  });
  it('a source down or not connected is could-not-check at its step, never a pass or a fail; unknown health is judged from the records', () => {
    const ps = checkAccess(row({ payment_status: 'pending' }), { paysimple: 'down', app_colaberry: 'ok' });
    expect(ps).toMatchObject({ result: 'could_not_check', first_failed: null, resolution: 'Check again when PaySimple answers' });
    expect(ps.steps[0]).toMatchObject({ state: 'could_not_check', detail: 'PaySimple is not answering, so this was not checked.' });
    expect(states(ps)).toEqual(['payment:could_not_check', 'enrollment:not_reached', 'activation:not_reached']);
    const app = checkAccess(row(), { paysimple: 'ok', app_colaberry: 'not_connected' });
    expect(states(app)).toEqual(['payment:passed', 'enrollment:could_not_check', 'activation:not_reached']);
    expect(app.steps[1].detail).toBe('app.colaberry is not connected, so this was not checked.');
    expect(checkAccess(row(), { paysimple: 'stale', app_colaberry: 'ok' }).first_failed).toBe('activation');
    expect(checkAccess(row(), {}).first_failed).toBe('activation');
  });
});

const NOW = new Date('2026-11-29T18:00:00Z');
const sys = (id: SystemFreshness['id'], status: SystemFreshness['status'], needed: string | null = null): SystemFreshness => ({ id, name: id, record_for: '', connection: 'live', connects_via: '', agent_reads: '', needed,
  status, synced_at: null, last_checked_at: null, error_class: null, stale_after_min: 60 });
const ticket = (over: Partial<TicketRow>): TicketRow => ({ id: 't-1', ticket_number: 101, title: 'Student support: DM conversation (Marcus Bell)', type: 'student_support', status: 'todo', priority: 'medium',
  created_at: '2026-11-24T12:00:00Z', assigned_to_type: 'ai_staff', enrollment_id: 'e-1', full_name: 'Marcus Bell', ...over });

describe('AO7.1 the Support overview', () => {
  const base = { now: NOW, systems: [sys('paysimple', 'ok'), sys('app_colaberry', 'ok'), sys('zendesk', 'not_connected', 'A Zendesk API token with read scope')] };
  it('each ticket about a student carries its check; a ticket with no student is listed with none; ages and types are counted', () => {
    const s = assembleSupport({ ...base, tickets: [ticket({}), ticket({ id: 't-2', ticket_number: 102, type: 'curriculum_support', enrollment_id: null, full_name: null, assigned_to_type: null, created_at: '2026-11-29T17:00:00Z' })],
      access: [row()], paidNoAccess: { count: 0, rows: [] } });
    expect(s.tickets[0]).toMatchObject({ number: 101, open_days: 5, assigned: 'AI staff', type: 'Mentor conversation (Reese)', student: { name: 'Marcus Bell', link: '/admin/admissions-ops/students/e-1' }, check: { first_failed: 'activation' } });
    expect(s.tickets[1]).toMatchObject({ open_days: 0, assigned: 'Unassigned', student: null, check: null });
    expect(s.by_type).toEqual([{ type: 'Mentor conversation (Reese)', n: 1, share: 50 }, { type: 'Curriculum conversation (Dara)', n: 1, share: 50 }]);
  });
  it('Zendesk shows as not connected with what it needs; the rule and the four-step procedure are always there', () => {
    const s = assembleSupport({ ...base, tickets: [], access: [], paidNoAccess: { count: 0, rows: [] } });
    expect(s.zendesk).toEqual({ state: 'not_connected', needs: 'A Zendesk API token with read scope', pulled_at: null, unread: null, total: null, tickets: [] });
    expect(s.rule).toBe(SUPPORT_RULE);
    expect(s.procedure.map((p) => p.step)).toEqual(['Payment', 'Enrollment', 'Activation', 'Reply']);
    expect(assembleSupport({ ...base, systems: [], tickets: [], access: [], paidNoAccess: { count: 0, rows: [] } }).zendesk.state).toBe('not_connected');
  });
  it('AO10.3 Zendesk connected: its open tickets with source time; a requester is a student only through a confirmed link', () => {
    const z = assembleSupport({ ...base, tickets: [], access: [], paidNoAccess: { count: 0, rows: [] }, zendesk: { state: 'connected', pulled_at: '2026-11-29T18:00:00.000Z', total: 31, tickets: [
      { id: 5001, subject: 'Cannot log in', status: 'open', updated_at: '2026-11-29T15:00:00.000Z', requester_id: '77', requester: 'Marcus Bell', requester_email: 'marcus@example.test', url: 'https://acme.zendesk.com/agent/tickets/5001', enterprise_ref: 'e-1' },
      { id: 5002, subject: 'Refund?', status: 'pending', updated_at: '2026-11-28T15:00:00.000Z', requester_id: '78', requester: 'Someone', requester_email: null, url: 'https://acme.zendesk.com/agent/tickets/5002', enterprise_ref: null }] } }).zendesk;
    expect(z).toMatchObject({ state: 'connected', pulled_at: '2026-11-29T18:00:00.000Z', total: 31, unread: null });
    expect(z.tickets[0]).toEqual({ id: 5001, subject: 'Cannot log in', status: 'open', updated_at: '2026-11-29T15:00:00.000Z', requester: 'Marcus Bell', url: 'https://acme.zendesk.com/agent/tickets/5001',
      student: { enrollment_id: 'e-1', link: '/admin/admissions-ops/students/e-1' } });
    expect(z.tickets[1].student).toBeNull();
  });
  it('AO10.3 Zendesk down: the reason is shown and no count or ticket is invented', () => {
    expect(zendeskBlock({ state: 'down', reason: 'Zendesk did not answer (UpstreamUnavailable)' }, 'n')).toEqual({ state: 'down', needs: 'n', pulled_at: null, unread: 'Zendesk did not answer (UpstreamUnavailable)', total: null, tickets: [] });
  });
  it('paid without access lists each student with the check and how many open tickets they already have', () => {
    const s = assembleSupport({ ...base, tickets: [ticket({})], access: [row()], paidNoAccess: { count: 14, rows: [row(), row({ enrollment_id: 'e-2', full_name: ' ', paysimple_charge: false, comp: true })] } });
    expect(s.paid_without_access).toMatchObject({ count: 14, window_days: 90 });
    expect(s.paid_without_access.students.map((x) => [x.name, x.open_tickets, x.check.first_failed])).toEqual([['Marcus Bell', 1, 'activation'], ['Unnamed', 0, 'payment']]);
  });
  it('PaySimple down in the freshness feed makes the payment step could-not-check on the screen', () => {
    expect(healthOf([sys('paysimple', 'down'), sys('gmail', 'down')])).toEqual({ paysimple: 'down' });
    const s = assembleSupport({ ...base, systems: [sys('paysimple', 'down'), sys('app_colaberry', 'ok')], tickets: [ticket({})], access: [row()], paidNoAccess: { count: 0, rows: [] } });
    expect(s.tickets[0].check).toMatchObject({ result: 'could_not_check', steps: [{ step: 'payment', state: 'could_not_check' }, { state: 'not_reached' }, { state: 'not_reached' }] });
  });
});

describe('AO7.1 the reads', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'supportQueries.ts'), 'utf8');
  it('the student is the DM room member who is not the AI staff member; only open student tickets are read; nothing is written', () => {
    expect(src).toContain("LOWER(COALESCE(e.email, '')) NOT IN (:staff)");
    expect(src).toContain("t.type::text IN (:types) AND t.status::text NOT IN ('done', 'cancelled')");
    // The SQL and code, not the comments that say what is never read.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect(code).not.toMatch(/card|routing|account_number/i);
  });
  it('the PaySimple charge uses the same rule as the Payments screen', () => {
    expect(src).toContain("s.plan <> 'comp' AND s.paysimple_payment_id IS NOT NULL");
    expect(src).toContain("e.paysimple_payment_id IS NOT NULL AND e.payment_mode = 'live'");
  });
});
