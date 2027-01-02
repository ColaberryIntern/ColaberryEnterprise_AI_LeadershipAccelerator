/**
 * Shared form states (WS1.3, from Aleem's site.js demo pilot form): invalid, loading, failure,
 * success, and the error summary. Not wired to any real form yet; this pins the helper.
 */
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { FieldError, FormErrorSummary, FormStates, summaryTitle, useFormStates } from '../behavior/formStates';

// Tell React this is a test environment that wraps updates in act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface V { name: string; mail: string }
const validate = (v: V) => {
  const e: Record<string, string> = {};
  if (!v.name.trim()) e.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.mail)) e.mail = 'Enter a work email, like name@company.com.';
  return e;
};

let api: FormStates<V>;
function Form(): React.ReactElement {
  api = useFormStates<V>(validate);
  return (
    <form>
      <FormErrorSummary errors={api.errors} action="book your demo pilot" fieldId={(n) => `f-${n}`} summaryRef={api.summaryRef} />
      {api.phase === 'failure' ? <div role="alert" tabIndex={-1} ref={api.failureRef} id="fail">failed</div> : null}
      <span id="phase">{api.phase}</span>
    </form>
  );
}

function mount(): () => void {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(<Form />); });
  return () => { act(() => { root.unmount(); }); host.remove(); };
}

const good: V = { name: 'Ada', mail: 'ada@company.com' };

describe('useFormStates', () => {
  it('happy path: idle, loading while sending, then success', async () => {
    const un = mount();
    let finish: () => void = () => undefined;
    const send = jest.fn(() => new Promise<void>((r) => { finish = r; }));
    let p: Promise<void> = Promise.resolve();
    act(() => { p = api.submit(good, send); });
    expect(api.phase).toBe('loading');
    await act(async () => { finish(); await p; });
    expect(api.phase).toBe('success');
    un();
  });

  it('invalid: lists every problem in a summary that takes focus, and sends nothing', () => {
    const un = mount();
    const send = jest.fn(() => Promise.resolve());
    act(() => { void api.submit({ name: '', mail: 'nope' }, send); });
    expect(send).not.toHaveBeenCalled();
    const sum = document.querySelector('.b-errsum') as HTMLElement;
    expect(sum.getAttribute('role')).toBe('alert');
    expect(sum.textContent).toContain('Fix 2 fields to book your demo pilot.');
    expect(Array.from(sum.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(['#f-name', '#f-mail']);
    expect(document.activeElement).toBe(sum);
    un();
  });

  it('a message clears as soon as its field becomes valid, and is never added by recheck', () => {
    const un = mount();
    act(() => { void api.submit({ name: '', mail: 'nope' }, jest.fn()); });
    act(() => { api.recheck({ name: 'Ada', mail: 'nope' }, 'name'); });
    expect(Object.keys(api.errors)).toEqual(['mail']);
    act(() => { api.reset(); });
    act(() => { api.recheck({ name: '', mail: '' }, 'name'); });
    expect(api.errors).toEqual({});
    un();
  });

  it('failure: the request rejecting shows the failure state, focused, with the answers kept', async () => {
    const un = mount();
    await act(async () => { await api.submit(good, () => Promise.reject(new Error('503'))); });
    expect(api.phase).toBe('failure');
    expect(document.activeElement).toBe(document.getElementById('fail'));
    un();
  });

  it('idempotency: a second submit while one is in flight sends once', async () => {
    const un = mount();
    let finish: () => void = () => undefined;
    const send = jest.fn(() => new Promise<void>((r) => { finish = r; }));
    let p: Promise<void> = Promise.resolve();
    act(() => { p = api.submit(good, send); void api.submit(good, send); });
    await act(async () => { finish(); await p; });
    expect(send).toHaveBeenCalledTimes(1);
    un();
  });
});

describe('form markup', () => {
  it('summary title is singular for one field', () => {
    expect(summaryTitle(1, 'send it')).toBe('Fix 1 field to send it.');
  });
  it('renders nothing when there are no errors; a field error carries its err- id', () => {
    const ref = React.createRef<HTMLDivElement>();
    expect(renderToStaticMarkup(<FormErrorSummary errors={{}} action="x" fieldId={(n) => n} summaryRef={ref} />)).toBe('');
    expect(renderToStaticMarkup(<FieldError name="mail" message="Bad" />)).toContain('id="err-mail"');
    expect(renderToStaticMarkup(<FieldError name="mail" />)).toBe('');
  });
});
