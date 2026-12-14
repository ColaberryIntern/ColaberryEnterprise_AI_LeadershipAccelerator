import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { InterviewForm } from '../InterviewForm';
import { anchorCards, CREATE_ID } from '../logic/anchorOptions';
import type { NewInterview } from '../careerPrepApi';

/**
 * Practice now (2026-12-11): a student with no booked interview practices against a pasted job posting, with no date.
 * Pilot tester 2 invented interviews 1 to 5 minutes ahead just to start practicing; this is the honest path.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function render(form: React.ComponentProps<typeof InterviewForm>['form']) {
  const onSubmit = jest.fn<void, [NewInterview]>();
  act(() => { root.render(<InterviewForm form={form} busy={false} onSubmit={onSubmit} onCancel={() => undefined} />); });
  return onSubmit;
}

/** React tracks input values itself, so set them through the native setter and fire input. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  act(() => { el.dispatchEvent(new Event('input', { bubbles: true })); });
}
const field = (label: string) => {
  const l = Array.from(host.querySelectorAll('label')).find((x) => x.textContent!.startsWith(label));
  return (l?.querySelector('input, textarea') ?? null) as HTMLInputElement | HTMLTextAreaElement | null;
};
const submit = () => act(() => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

describe('Practice now', () => {
  it('is offered by name as a card, with no date needed', () => {
    const card = anchorCards([]).find((c) => c.id === CREATE_ID)!;
    expect(card.title).toBe('Practice now');
    expect(card.line).toMatch(/job posting/);
    expect(card.line).toMatch(/No date needed/);
  });

  it('shows the company and job posting boxes in practice mode, and no date', () => {
    render({ mode: 'practice', type: 'technical' });
    expect(field('Company (optional)')).not.toBeNull();
    expect(field('Job posting (optional)')).toBeInstanceOf(HTMLTextAreaElement);
    expect((field('Job posting (optional)') as HTMLTextAreaElement).maxLength).toBe(20000);
    expect(host.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(host.querySelector('button[type="submit"]')!.textContent).toBe('Start practicing');
  });

  it('sends the pasted posting and company, trimmed', () => {
    const onSubmit = render({ mode: 'practice', type: 'technical' });
    type(field('Role')!, ' BI Developer ');
    type(field('Company (optional)')!, ' Acme Gear ');
    type(field('Job posting (optional)')!, '  Own 60 Power BI semantic models in T-SQL.  ');
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ mode: 'practice', role: 'BI Developer', type: 'technical', company: 'Acme Gear', jdText: 'Own 60 Power BI semantic models in T-SQL.' });
  });

  it('leaves the posting and company out when they are blank, exactly as before', () => {
    const onSubmit = render({ mode: 'practice', type: 'behavioral' });
    type(field('Role')!, 'Data Analyst');
    type(field('Job posting (optional)')!, '    ');
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ mode: 'practice', role: 'Data Analyst', type: 'behavioral' });
  });

  it('still needs a role', () => {
    const onSubmit = render({ mode: 'practice', type: 'technical' });
    type(field('Job posting (optional)')!, 'A posting with no role typed.');
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('Fill in the role.');
  });

  it('leaves Add an interview unchanged: company required, date box shown, no optional posting label', () => {
    render({ mode: 'add' });
    expect(host.querySelector('input[type="datetime-local"]')).not.toBeNull();
    expect(field('Company (optional)')).toBeNull();
    expect(field('Job description or invite (optional)')).not.toBeNull();
  });
});
