/**
 * EP1.6 staff recap: AI draft fills the form (nothing saved until Save), an AI failure says so and keeps the
 * form for a hand-written recap, Save sends the structured recap, Publish and Unpublish, actions round-trip.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffMeetingsPanel, { actionsToText, textToActions } from '../StaffMeetingsPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'put', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/meetings`;
const MEETING = { id: 'm1', startsAt: '2026-12-01T16:00:00.000Z', status: 'booked', link: null, recap: null, recapStatus: 'none' };

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffMeetingsPanel clientId={ID} />); });
  await settle();
}
const btn = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const field = (label: string) => container.querySelector(`[aria-label="${label}"]`) as HTMLTextAreaElement | HTMLInputElement;
function type(el: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
async function click(el?: HTMLElement): Promise<void> { await act(async () => { el!.click(); }); await settle(); }
afterEach(() => { act(() => root?.unmount()); container?.remove(); Object.values(m).forEach((f) => f.mockReset()); });

describe('EP1.6 StaffMeetingsPanel', () => {
  it('actions round-trip through the one-line format', () => {
    const a = [{ text: 'Send pay apps', owner: 'Dana', dueOn: '2026-12-04' }, { text: 'Review', owner: null, dueOn: null }];
    expect(textToActions(actionsToText(a))).toEqual(a);
  });

  it('AI draft fills the form without saving; Save sends the structured recap', async () => {
    m.get.mockResolvedValue({ data: { meetings: [MEETING] } });
    m.post.mockResolvedValue({ data: { aiFailed: false, recap: { summary: 'Agreed.', decisions: ['Round'], actions: [{ text: 'Send', owner: 'Dana', dueOn: null }], recordingUrl: null } } });
    m.put.mockResolvedValue({ data: {} });
    await render();
    await click(btn('Write the recap'));
    await act(async () => { type(field('Meeting notes'), 'raw notes'); });
    await click(btn('Draft with AI'));
    expect(m.post).toHaveBeenCalledWith(`${BASE}/m1/recap/draft`, { notes: 'raw notes' });
    expect(m.put).not.toHaveBeenCalled();
    expect((field('Summary') as HTMLTextAreaElement).value).toBe('Agreed.');
    await click(btn('Save draft'));
    expect(m.put).toHaveBeenCalledWith(`${BASE}/m1/recap`, { summary: 'Agreed.', decisions: ['Round'], actions: [{ text: 'Send', owner: 'Dana', dueOn: null }], recordingUrl: null });
  });

  it('an AI failure says so and leaves the form for a hand-written recap', async () => {
    m.get.mockResolvedValue({ data: { meetings: [MEETING] } });
    m.post.mockResolvedValue({ data: { aiFailed: true, recap: { decisions: [], actions: [] } } });
    await render();
    await click(btn('Write the recap'));
    await act(async () => { type(field('Meeting notes'), 'n'); });
    await click(btn('Draft with AI'));
    expect(container.textContent).toContain('The AI could not draft this one. Write it below.');
    expect(field('Summary')).not.toBeNull();
  });

  it('publish a drafted recap; unpublish a published one', async () => {
    m.get.mockResolvedValue({ data: { meetings: [{ ...MEETING, recap: { decisions: [], actions: [], summary: 'x' }, recapStatus: 'draft' }] } });
    m.put.mockResolvedValue({ data: {} });
    await render();
    await click(btn('Publish to the client'));
    expect(m.put).toHaveBeenCalledWith(`${BASE}/m1/recap/published`, { published: true });
    act(() => root?.unmount()); container.remove();
    m.get.mockResolvedValue({ data: { meetings: [{ ...MEETING, recap: { decisions: [], actions: [] }, recapStatus: 'published' }] } });
    await render();
    await click(btn('Unpublish'));
    expect(m.put).toHaveBeenLastCalledWith(`${BASE}/m1/recap/published`, { published: false });
  });
});
