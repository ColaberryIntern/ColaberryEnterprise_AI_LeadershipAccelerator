/** BE7.2: the AI interview form asks "What brought you here?" only of visitors from the Split the Work page. */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import { DemoPilotV2 } from '../DemoPilotV2';
import { EMPTY, toIntakeBody } from '../demoPilotModel';

jest.mock('../../../utils/tracker', () => ({ identifyVisitor: jest.fn(), trackEvent: jest.fn() }));

const html = (search: string): string => {
  window.history.replaceState({}, '', `/demo-pilot${search}`);
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/demo-pilot${search}`]}><DemoPilotV2 /></MemoryRouter>);
};
afterAll(() => window.history.replaceState({}, '', '/'));

it('is asked of those visitors and nobody else', () => {
  expect(html('?from=split-the-work&tl=AB2C')).toContain('What brought you here?');
  expect(html('')).not.toContain('What brought you here?');
  expect(html('?utm_source=linkedin')).not.toContain('What brought you here?');
});

it('is sent only when answered', () => {
  const body = (over: object) => (toIntakeBody as (...a: unknown[]) => Record<string, unknown>)({ ...EMPTY, ...over }, {}, '');
  expect(body({ heardFrom: 'event' }).heardFrom).toBe('event');
  expect(body({})).not.toHaveProperty('heardFrom');
});

it('keeps the answer the visitor picks (the select is wired to the form)', () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/demo-pilot?from=split-the-work');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<MemoryRouter initialEntries={['/demo-pilot?from=split-the-work']}><DemoPilotV2 /></MemoryRouter>); });
  const select = container.querySelector('#dp-heard') as HTMLSelectElement;
  expect(select).not.toBeNull();
  act(() => {
    select.value = 'event';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // A controlled select snaps back to the form's value, so this holds only if the change reached form.heardFrom.
  expect((container.querySelector('#dp-heard') as HTMLSelectElement).value).toBe('event');
  act(() => root.unmount());
  container.remove();
});
