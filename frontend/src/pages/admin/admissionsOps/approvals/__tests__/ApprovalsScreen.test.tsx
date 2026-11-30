import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ApprovalsScreen from '../ApprovalsScreen';
import { decideApproval, listApprovals, type ApprovalItem } from '../../../../../services/admissionsOpsApprovalsApi';

jest.mock('../../../../../services/admissionsOpsApprovalsApi', () => ({ listApprovals: jest.fn(), decideApproval: jest.fn() }));
const list = listApprovals as unknown as jest.Mock;
const decide = decideApproval as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ITEM: ApprovalItem = {
  id: 'ap-1', created_at: '2026-12-02T15:00:00.000Z', level: 3, action: 'student360.draftMessage', kind: 'Draft a message', screen: 'student360', channel: 'email',
  what: 'Draft a message', why: 'Unanswered email from Nov 12', draft: 'Hi Renee, thanks for your patience.',
  records: [{ system: 'app_colaberry', ref: 'e-1', href: '/admin/admissions-ops/students/e-1' }],
  prepared_by_kind: 'agent', prepared_by: 'aura', on_behalf_of: 'taiwo@example.test', status: 'open', decided_by: null, decided_at: null, copy_text: null, deep_link: null,
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); list.mockResolvedValue([ITEM]); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => {
  await act(async () => { root.render(<MemoryRouter><ApprovalsScreen /></MemoryRouter>); });
  for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const click = async (id: string) => { await act(async () => { (q(id) as HTMLButtonElement).click(); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };

describe('AO5.3 Approvals screen', () => {
  it('shows each item with its kind, channel, why, draft, record and who prepared it', async () => {
    await mount();
    expect(list).toHaveBeenCalledWith('open');
    const t = q('approval-ap-1')?.textContent ?? '';
    expect(t).toContain('Draft a message, email');
    expect(t).toContain('Why: Unanswered email from Nov 12');
    expect(q('approval-draft-ap-1')?.textContent).toBe('Hi Renee, thanks for your patience.');
    expect(t).toContain('Prepared by AURA (aura) for taiwo@example.test');
    expect(t).toContain('From Student 360.');
    expect(q('approvals-why')).not.toBeNull();
    expect(host.querySelector('a[href="/admin/admissions-ops/students/e-1"]')).not.toBeNull();
  });
  it('approve records the decision, says nothing was sent, and reloads', async () => {
    decide.mockResolvedValue({ status: 'decided', approval_id: 'ap-1', decision: 'approved', decided_by: 'taiwo@example.test', already: false });
    await mount();
    await click('approve-ap-1');
    expect(decide).toHaveBeenCalledWith('ap-1', 'approve');
    expect(q('approvals-message')?.textContent).toBe('Approved. Nothing was sent.');
    expect(list).toHaveBeenCalledTimes(2);
  });
  it('a second decision says the first stands; a refusal shows the reason', async () => {
    decide.mockResolvedValue({ status: 'decided', approval_id: 'ap-1', decision: 'held', decided_by: 'owner@example.test', already: true });
    await mount();
    await click('approve-ap-1');
    expect(q('approvals-message')?.textContent).toBe('Already held by owner@example.test; that decision stands.');
    decide.mockRejectedValue({ response: { status: 403, data: { reason: 'level_5_needs_a_leadership_approver' } } });
    await click('hold-ap-1');
    expect(q('approvals-message')?.textContent).toBe('A level 5 item needs a leadership approver.');
  });
  it('an approved item offers the text to copy and the record; it was not sent', async () => {
    list.mockResolvedValue([{ ...ITEM, status: 'approved', decided_by: 'taiwo@example.test', decided_at: '2026-12-02T16:00:00.000Z', copy_text: ITEM.draft, deep_link: '/admin/admissions-ops/students/e-1' }]);
    await mount();
    await click('approvals-tab-approved');
    expect(list).toHaveBeenLastCalledWith('approved');
    expect(q('decided-ap-1')?.textContent).toMatch(/^Approved by taiwo@example\.test, .*\. Nothing was sent\.$/);
    expect(q('copy-ap-1')).not.toBeNull();
    expect(q('approve-ap-1')).toBeNull();
  });
  it('an empty queue says so; a failed load says so', async () => {
    list.mockResolvedValue([]);
    await mount();
    expect(host.textContent).toContain('Nothing is waiting for a decision.');
    act(() => root.unmount()); root = createRoot(host);
    list.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('approvals-error')).not.toBeNull();
  });
});
