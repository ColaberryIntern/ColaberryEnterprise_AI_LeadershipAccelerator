/** BE7.2: the AI interview form asks "What brought you here?" only of visitors from the Split the Work page. */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DemoPilotV2 } from '../DemoPilotV2';
import { EMPTY, toIntakeBody } from '../demoPilotModel';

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
