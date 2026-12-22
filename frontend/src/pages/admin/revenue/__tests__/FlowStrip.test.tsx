import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import FlowStrip from '../FlowStrip';
import type { RevenueScreen } from '../screens';
import type { SummaryState } from '../revenueSummary';

const ALL = ['revenue', 'leads', 'lead_queue'];
const everything = (_s: RevenueScreen) => true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function show(state: SummaryState, activeId: Parameters<typeof FlowStrip>[0]['activeId'] = null, reachable = everything): void {
  act(() => { root.render(<MemoryRouter><FlowStrip state={state} activeId={activeId} held={ALL} reachable={reachable} /></MemoryRouter>); });
}
const values = () => [...host.querySelectorAll('.rev-flow-v')].map((v) => v.textContent);
const keys = () => [...host.querySelectorAll('.rev-flow-box')].map((a) => a.getAttribute('data-testid'));

describe('FlowStrip states', () => {
  it('loading: every reachable box says Loading, the strip is busy, and no number appears', () => {
    show({ status: 'loading' });
    expect(values()).toEqual(Array(6).fill('Loading'));
    expect(host.querySelector('[data-testid="rev-flow"]')!.getAttribute('aria-busy')).toBe('true');
    expect(host.textContent).not.toMatch(/\d/);
  });

  it('error: every box says Unavailable, never 0', () => {
    show({ status: 'error' });
    expect(values()).toEqual(Array(6).fill('Unavailable'));
    expect(host.textContent).not.toMatch(/\b0\b/);
  });

  it.each(['off', 'denied'] as const)('%s: no strip at all', (status) => {
    show({ status });
    expect(host.querySelector('[data-testid="rev-flow"]')).toBeNull();
  });

  it('ready: only boxes the endpoint returned a field for, linked to their section', () => {
    show({ status: 'ready', data: { brand: null, window: { start: '', end: '', days: 30, timezone: 'America/Chicago' }, unscoped: [],
      fields: { leadsTotal: { value: 9, unit: 'count', source: 's', pulledAt: 'p' }, pipelineOpen: { notMeasured: 'Source unavailable (TimeoutError)' } } } });
    expect(keys()).toEqual(['rev-flow-leads', 'rev-flow-openPipeline']);
    expect(values()).toEqual(['9', 'Not measured']);
    expect(host.querySelector('[data-testid="rev-flow-openPipeline"]')!.getAttribute('title')).toContain('TimeoutError');
    expect(host.querySelector('[data-testid="rev-flow-leads"]')!.getAttribute('href')).toBe('/admin/leads');
  });

  it('highlights the open section and marks it as the current page', () => {
    show({ status: 'loading' }, 'cash');
    const on = host.querySelectorAll('.rev-flow-box.on');
    expect(on).toHaveLength(1);
    expect(on[0].getAttribute('data-testid')).toBe('rev-flow-collected');
    expect(on[0].getAttribute('aria-current')).toBe('page');
  });

  it('a box whose section the viewer cannot reach is not drawn, even while loading', () => {
    show({ status: 'loading' }, null, (s) => s.id === 'leads');
    expect(keys()).toEqual(['rev-flow-leads']);
  });
});
