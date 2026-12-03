import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import CheckinSurveyAnswer, { countWords } from '../CheckinSurveyAnswer';

/** WL5.6: the class survey box on the check-in page. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const question = (over: Record<string, unknown> = {}) => ({
  key: 'eats-your-week', kind: 'survey' as const, q: 'What eats your week?', options: [], answer: null, revealed: false, my_choice: null,
  my_text: null as string | null, theater: { state: 'voting' as 'voting' | 'locked' | 'revealed' }, ...over,
});

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const mount = (el: React.ReactElement) => act(() => { root.render(el); });
const $ = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement & HTMLButtonElement | null;
const status = () => $('checkin-survey-status')!.textContent;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
function type(v: string) {
  const input = $('checkin-survey-input')!;
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => { set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
const click = (id: string) => act(() => { $(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

it('counts words the way the server does', () => {
  expect(countWords('  one   two three ')).toBe(3);
  expect(countWords('')).toBe(0);
});

it('sends an answer of 5 words or less and shows it is on screen', async () => {
  const answer = jest.fn().mockResolvedValue(undefined);
  mount(<CheckinSurveyAnswer question={question()} answer={answer} />);
  expect(host.textContent).toContain('What eats your week?');
  type('  weekly status reports ');
  expect(status()).toBe('3 of 5 words. Nobody sees who wrote it.');
  click('checkin-survey-send');
  await flush();
  expect(answer).toHaveBeenCalledWith('eats-your-week', 'weekly status reports');
  expect(status()).toBe('On screen: weekly status reports. You can change it.');
  expect($('checkin-survey-send')!.textContent).toBe('Update');
});

it('a 6-word answer is held back with the plain message and never sent', () => {
  const answer = jest.fn();
  mount(<CheckinSurveyAnswer question={question()} answer={answer} />);
  type('one two three four five six');
  expect(status()).toBe('Keep it to 5 words or less.');
  expect($('checkin-survey-send')!.disabled).toBe(true);
  act(() => { $('checkin-survey-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(answer).not.toHaveBeenCalled();
});

it('shows the server refusal message as written', async () => {
  const answer = jest.fn().mockRejectedValue({ response: { data: { error: 'Leave out emails, phone numbers and links.' } } });
  mount(<CheckinSurveyAnswer question={question()} answer={answer} />);
  type('mail a@b.co');
  click('checkin-survey-send');
  await flush();
  expect(status()).toBe('Leave out emails, phone numbers and links.');
});

it('keeps the saved answer after a reload and locks when answers close', () => {
  mount(<CheckinSurveyAnswer question={question({ my_text: 'email triage', theater: { state: 'locked' } })} answer={jest.fn()} />);
  expect($('checkin-survey-input')!.value).toBe('email triage');
  expect($('checkin-survey-input')!.disabled).toBe(true);
  expect(status()).toBe('Answers are closed. Yours: email triage');
});

it('a signed-in companion without an answer method points to the check-in page', () => {
  mount(<CheckinSurveyAnswer question={question()} />);
  expect(host.textContent).toContain('Answer this one on the class check-in page.');
  expect($('checkin-survey-input')).toBeNull();
});
