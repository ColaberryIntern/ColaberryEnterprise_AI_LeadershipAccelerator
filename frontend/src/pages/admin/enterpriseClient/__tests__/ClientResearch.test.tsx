/**
 * 2026-12-22: the Research tab shows the sourced public dossier (each fact with its source), the
 * systems list, and "Research again", which asks the backend once and shows the refusal's own words.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockPost = jest.fn();
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { post: (...a: unknown[]) => mockPost(...a) } }));

/* eslint-disable import/first */
import ClientResearch from '../ClientResearch';
import type { ClientDetail } from '../clientTypes';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-2222-4333-8444-555555555555';
const DOSSIER = {
  industry: 'Commercial painting', location: 'Arlington, MA', dropped: 1, generated_at: '2026-12-22T18:00:00Z',
  sources: ['https://www.wtkenney.com/about/'],
  sections: {
    profile: [{ text: 'Paints hospitals and campuses across New England.', source: 'https://www.wtkenney.com/about/' }],
    how_they_work: [{ text: 'T and M tickets are paper.', source: 'interview' }],
    competitors: [{ text: 'A planted fact.', source: 'javascript:alert(1)' }],
  },
};

function client(over: Partial<ClientDetail> = {}): ClientDetail {
  return {
    id: ID, interviewedAt: '2026-12-15T12:00:00Z',
    research: { summary: 'A commercial painter.', systems: ['Accounting system', 'Estimator spreadsheet'], open_questions: ['Who signs?'], dossier: DOSSIER },
    pilotOptions: [{ title: 'Signed tickets on site', service: 'Build', what_it_does: 'Phone tickets.', success_measure: 'Same day.', first_step: 'One job.', why_this_fits: 'Unsigned work goes unpaid.' }],
    ...over,
  } as unknown as ClientDetail;
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  jest.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (c: ClientDetail, reload = jest.fn()) => act(() => root.render(<ClientResearch c={c} reload={reload} />));
const button = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Research again') as HTMLButtonElement | undefined;

describe('the dossier', () => {
  it('shows each fact with a numbered source tag, the systems, and the counts', () => {
    render(client());
    const text = host.textContent || '';
    expect(text).toContain('Paints hospitals and campuses across New England.');
    const link = host.querySelector('a.ecp-src[href="https://www.wtkenney.com/about/"]') as HTMLAnchorElement;
    expect(link.textContent).toBe('1wtkenney.com');
    expect(link.rel).toBe('noopener noreferrer');
    expect(text).toContain('Estimator spreadsheet');
    expect(text).toContain('3 facts, 1 dropped as unsourced');
    expect(host.querySelector('[data-testid="glance"]')!.textContent).toContain('Arlington, MA');
  });

  it('tags interview facts as Interview, and puts open questions in "Ask in the meeting"', () => {
    render(client());
    const how = [...host.querySelectorAll('.ecp-facts li')].find((li) => li.textContent!.includes('T and M tickets are paper.'))!;
    expect(how.querySelector('.ecp-src--int')!.textContent).toBe('Interview');
    expect(host.querySelector('[data-testid="ask-list"]')!.textContent).toContain('Who signs?');
  });

  it('never renders a non-web source as a link', () => {
    render(client());
    expect(host.querySelector('a[href^="javascript"]')).toBeNull();
    const planted = [...host.querySelectorAll('.ecp-facts li')].find((li) => li.textContent!.includes('A planted fact.'))!;
    expect(planted.textContent).toContain('Source not shown');
  });

  it('says plainly when there is no dossier: older research, or a run that could not search', () => {
    render(client({ research: { summary: 'Old.' } } as Partial<ClientDetail>));
    expect(host.textContent).toContain('Researched before the public dossier existed');
    render(client({ research: { summary: 'Failed.', dossier: null } } as Partial<ClientDetail>));
    expect(host.textContent).toContain('could not be done for this run');
  });

  it('2026-12-22: research that gave up says so in red, and Research again is offered', () => {
    render(client({ research: null, researchState: 'gave_up', researchAttempts: 3 } as Partial<ClientDetail>));
    expect(host.querySelector('[data-testid="research-gave-up"]')!.textContent).toContain('failed after 3 attempts');
    expect(button()).toBeDefined();
  });

  it('says research is coming when there is none yet (boundary: no research at all)', () => {
    render(client({ research: null } as Partial<ClientDetail>));
    expect(host.textContent).toContain('a few minutes after the interview');
    expect(host.querySelector('[data-testid="dossier"]')).toBeNull();
  });
});

describe('research again', () => {
  it('asks once, says it is working, and reloads', async () => {
    mockPost.mockResolvedValue({ data: { ok: true, result: 'queued' } });
    const reload = jest.fn();
    render(client(), reload);
    await act(async () => { button()!.click(); });
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith(`/api/admin/enterprise-clients/${ID}/research/rerun`, {});
    expect(host.textContent).toContain('Researching again');
    expect(reload).toHaveBeenCalled();
  });

  it("shows the backend's refusal in its own words", async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'The interview is not finished, so there is nothing to research yet.' } } });
    render(client());
    await act(async () => { button()!.click(); });
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('The interview is not finished, so there is nothing to research yet.');
  });

  it('is not offered before the interview', () => {
    render(client({ interviewedAt: null }));
    expect(button()).toBeUndefined();
  });
});
