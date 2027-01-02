/** The build plan card: nothing is approved until every flag is ticked, and it approves exactly the plan on screen. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import ClientPlanCard, { planHeadline, POLL_MS } from '../ClientPlanCard';
import type { ClientPlanReview } from '../clientTypes';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'put', jest.Mock>;
const BASE = '/api/admin/enterprise-clients/c1/plan';
const FLAGS = [{ code: 'thin', message: 'The plan is thin: 9 stories.', details: [] }, { code: 'open_questions', message: '1 question is open.', details: ['Who signs a quote?'] }];
const review = (over: Partial<ClientPlanReview> = {}): ClientPlanReview => ({
  project: true, running: false, attempts: 1, notes: { kickoff: '', decisions: [] },
  plan: { status: 'ready', at: '2026-12-29T18:00:00Z', version: 2, sha: 'sha2', stories: 9, requirements: 10, releases: 1, flags: FLAGS },
  outline: { releases: [{ key: 'r0', name: 'First quote', goal: 'g', stories: [{ id: 'STORY-001', title: 'Write a quote' }] }], requirements: [{ id: 'REQ-1', statement: 'A manager signs' }] },
  published: { version: 1, stories: 5 }, storiesOnBoard: 0,
  pages: { state: 'current', canRebuild: false, pages: [{ kind: 'demo', planVersion: null, builtAt: 'x' }] }, ...over,
});

let container: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const show = async (r: ClientPlanReview) => {
  m.get.mockResolvedValue({ data: { plan: r } });
  container = document.body.appendChild(document.createElement('div'));
  await act(async () => { root = createRoot(container); root.render(<ClientPlanCard clientId="c1" />); });
  await settle();
};
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const click = async (el?: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(() => { m.get.mockReset(); m.post.mockReset().mockResolvedValue({ data: {} }); m.put.mockReset().mockResolvedValue({ data: {} }); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); jest.useRealTimers(); });

it('approve waits for every tick, then sends the plan on screen and what was ticked', async () => {
  await show(review());
  expect(container.textContent).toContain('No tasks are loaded yet');
  expect(button('Approve and load tasks')!.disabled).toBe(true);
  await click(container.querySelector('#flag-thin'));
  expect(button('Approve and load tasks')!.disabled).toBe(true);
  await click(container.querySelector('#flag-open_questions'));
  await click(button('Approve and load tasks'));
  expect(m.post).toHaveBeenCalledWith(`${BASE}/approve`, { expectedSha: 'sha2', acknowledgeFlags: ['thin', 'open_questions'] });
});

it('ticks do not carry over to a new plan', async () => {
  await show(review());
  await click(container.querySelector('#flag-thin'));
  await click(container.querySelector('#flag-open_questions'));
  m.get.mockResolvedValue({ data: { plan: review({ plan: { ...review().plan!, sha: 'sha3', version: 3 } }) } });
  await click(button('Build the plan again'));
  expect(m.post).toHaveBeenCalledWith(`${BASE}/generate`, {});
  expect(button('Approve and load tasks')!.disabled).toBe(true);
});

it('lists every source the plan was written from, and how much of it', async () => {
  const s = (label: string, chars: number, used: number, readable = true) => ({ key: 'file', label, chars, used, readable });
  await show(review({ plan: { ...review().plan!, sources: [s('Interview transcript', 90, 90), s('spec.pdf', 9000, 4500), s('scan.pdf', 0, 0, false), s('Our research', 50, 0)] } }));
  expect(Array.from(container.querySelectorAll('[data-testid="plan-sources"] li')).map((l) => l.textContent)).toEqual([
    'Interview transcript: used in full', 'spec.pdf: used 4,500 of 9,000 characters', 'scan.pdf: could not be read', 'Our research: did not fit, not used',
  ]);
});

it('a plan with a gap cannot be approved', async () => {
  await show(review({ plan: { ...review().plan!, flags: [{ code: 'not_publishable', message: 'gap', details: [] }] } }));
  await click(container.querySelector('#flag-not_publishable'));
  expect(button('Approve and load tasks')!.disabled).toBe(true);
});

it('an open question becomes a decision, saved once it is answered', async () => {
  await show(review());
  await click(button('Answer it'));
  expect(button('Save notes')!.disabled).toBe(true);
  await type(container.querySelector('[aria-label="Answer 1"]'), 'The branch manager');
  await click(button('Save notes'));
  expect(m.put).toHaveBeenCalledWith(`${BASE}/notes`, { kickoff: '', decisions: [{ question: 'Who signs a quote?', answer: 'The branch manager' }] });
  expect(container.textContent).toContain('Build the plan again to use them');
});

it('building again saves what was typed first, and waits for a half-written decision', async () => {
  await show(review());
  await type(container.querySelector('#plan-kickoff'), 'yard first');
  await click(button('Build the plan again'));
  expect(m.put).toHaveBeenCalledWith(`${BASE}/notes`, { kickoff: 'yard first', decisions: [] });
  expect(m.put.mock.invocationCallOrder[0]).toBeLessThan(m.post.mock.invocationCallOrder[0]);
  await click(button('Add a decision'));
  expect(button('Build the plan again')!.disabled).toBe(true);
});

it('a refusal is shown in its own words and nothing typed is lost', async () => {
  await show(review({ plan: { ...review().plan!, flags: [] } }));
  await type(container.querySelector('#plan-kickoff'), 'call the yard first');
  m.post.mockRejectedValue({ response: { data: { error: "Only Ali can approve a client's plan or rebuild their pages." } } });
  await click(button('Approve and load tasks'));
  expect(container.querySelector('[role="alert"]')!.textContent).toContain('Only Ali');
  expect((container.querySelector('#plan-kickoff') as HTMLTextAreaElement).value).toBe('call the yard first');
});

it('rebuilding the pages asks first, and an unknown page version is not called old', async () => {
  await show(review({ pages: { state: 'behind', canRebuild: true, pages: [{ kind: 'demo', planVersion: null, builtAt: 'x' }] } }));
  expect(container.textContent).toContain('Demo: plan version unknown');
  await click(button('Rebuild the pages'));
  expect(m.post).not.toHaveBeenCalled();
  await click(button('Yes, rebuild'));
  expect(m.post).toHaveBeenCalledWith(`${BASE}/rebuild-pages`, {});
});

it('a client whose tasks are loaded gets no button that writes or approves', async () => {
  await show(review({ plan: null, outline: null, storiesOnBoard: 8 }));
  expect(container.textContent).toContain('8 stories are already on the board');
  expect([button('Approve and load tasks'), button('Write the plan now'), button('Save notes')]).toEqual([undefined, undefined, undefined]);
});

it('checks again by itself while a plan is being written, and stops after', async () => {
  jest.useFakeTimers();
  await show(review({ running: true }));
  expect(button('Approve and load tasks')).toBeUndefined();
  m.get.mockResolvedValue({ data: { plan: review() } });
  await act(async () => { jest.advanceTimersByTime(POLL_MS); });
  await settle();
  expect(container.textContent).toContain('Waiting for your approval');
  await act(async () => { jest.advanceTimersByTime(POLL_MS * 3); });
  expect(m.get).toHaveBeenCalledTimes(2);
});

it.each([
  ['Not started', { project: false, plan: null }], ['No plan yet', { plan: null }], ['Failed', { plan: { status: 'failed', at: 'x', error_class: 'TimeoutError' } }],
  ['Approved', { plan: { status: 'approved', at: '2026-12-29T18:00:00Z' }, storiesOnBoard: 35 }],
] as Array<[string, Partial<ClientPlanReview>]>)('says %s', async (badge, over) => {
  await show(review());
  expect(planHeadline(review(over)).badge).toBe(badge);
});
