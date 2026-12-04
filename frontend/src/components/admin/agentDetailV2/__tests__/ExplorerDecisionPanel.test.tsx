/**
 * TEST STYLE: this repo has no `@testing-library/react`; frontend suites drive React through
 * `createRoot` and `act`. Matching the sibling suites rather than adding a dependency.
 *
 * What these tests protect is HONESTY, not appearance.
 *
 * The panel's colours are a claim about the decision, and a reviewer approves a real send on the
 * strength of them. The cases below pin the claims that are easiest to soften by accident: that a
 * dormant learner and a shadow-mode decision are surfaced rather than buried, that a measured zero
 * is not quietly merged with an unrecorded one, and that what the Governor passed over is shown
 * alongside what it chose.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ExplorerDecisionPanel from '../ExplorerDecisionPanel';
import type { ExplorerDecisionContext } from '../../../../services/mayaConsoleApi';

// Sibling suites set this; without it React warns on every act() call and buries real output.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ctx(over: Partial<ExplorerDecisionContext> = {}): ExplorerDecisionContext {
  return {
    decision_id: '391f4197-bf86-4a4d-881c-7bdbbd4c4805',
    decision_date: '2026-12-04',
    mode: 'shadow',
    primary_state: 'NOT_STARTED',
    overlays: ['DORMANT', 'EVENT_READY'],
    e_score: 5,
    i_score: 1,
    f_score: 0,
    selected_action: 'SEND_EMAIL',
    reason: 'state=NOT_STARTED | dormant (>14d) | campaign=explorer_activation_restart | consent: can_spam_opt_out',
    candidates: [
      { action_type: 'SEND_EMAIL', campaign_key: 'explorer_activation_restart', priority_tier: 6, intra_tier_score: 70, rationale: ['dormant (>14d)'], chosen: true },
      { action_type: 'SEND_EMAIL', campaign_key: 'explorer_weekly_digest', priority_tier: 9, intra_tier_score: 30, rationale: ['general nurture'], chosen: false },
    ],
    suppressed: [
      { action_type: 'SEND_EMAIL', campaign_key: 'explorer_weekly_digest', reason: 'lower priority than tier 6' },
    ],
    assets: [{ title: 'Welcome to Your AI Preview', asset_type: 'LESSON', url: '/portal/runtime/abc' }],
    ai_involved: false,
    ai_rationale: null,
    ruleset_version: 'v3',
    executed: false,
    ...over,
  };
}

let container: HTMLDivElement;
let root: Root;

async function mount(d: ExplorerDecisionContext): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<ExplorerDecisionPanel decision={d} />);
  });
}

/** The chip carrying exactly this text, so a colour assertion cannot land on the wrong element. */
function chip(text: string): HTMLElement | null {
  return (Array.from(container.querySelectorAll('span.badge')) as HTMLElement[])
    .find((s) => (s.textContent || '').trim() === text) ?? null;
}

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

describe('ExplorerDecisionPanel', () => {
  it('shows the Governor reason verbatim rather than a summary of it', async () => {
    const c = ctx();
    await mount(c);
    expect(container.textContent).toContain(c.reason);
  });

  it('surfaces a dormant learner as something to weigh, not as neutral context', async () => {
    await mount(ctx());
    expect(chip('dormant')!.className).toContain('bg-warning');
  });

  it('flags a decision that was never marked executed', async () => {
    await mount(ctx({ mode: 'shadow' }));
    expect(chip('decision mode: shadow')!.className).toContain('bg-warning');
  });

  it('does not flag the mode when the decision is live', async () => {
    await mount(ctx({ mode: 'live' }));
    expect(container.textContent).not.toMatch(/decision mode/i);
  });

  it('calls out opt-out consent', async () => {
    await mount(ctx());
    expect(chip('consent: can spam opt out')!.className).toContain('bg-warning');
  });

  it('does not call out an express opt-in as a concern', async () => {
    await mount(ctx({ reason: 'state=X | consent: express_opt_in' }));
    expect(chip('consent: express opt in')!.className).toContain('bg-success');
  });

  it('treats a measured zero engagement as something to weigh', async () => {
    await mount(ctx({ e_score: 0 }));
    expect(chip('no engagement signal')!.className).toContain('bg-warning');
  });

  it('does not report an unrecorded score as a zero', async () => {
    await mount(ctx({ e_score: null }));
    expect(chip('no engagement signal')).toBeNull();
    expect(chip('engagement not scored')!.className).toContain('bg-info');
    expect(container.textContent).toContain('not scored');
  });

  it('shows what was chosen beside what was considered and what was passed over', async () => {
    await mount(ctx());
    const text = container.textContent || '';
    expect(text).toContain('chosen');
    expect(text).toContain('considered');
    expect(text).toContain('passed over');
    expect(text).toContain('lower priority than tier 6');
  });

  it('says so when no library asset matched, rather than showing an empty row', async () => {
    await mount(ctx({ assets: [] }));
    expect(chip('no library asset matched')).not.toBeNull();
  });

  it('renders a decision stripped to nothing without throwing', async () => {
    await mount(ctx({
      overlays: [], candidates: [], suppressed: [], assets: [],
      reason: '', primary_state: null, e_score: null, i_score: null, f_score: null,
      ruleset_version: '',
    }));

    const text = container.textContent || '';
    expect(text).toMatch(/why this person/i);
    expect(text).toContain('unknown');
    expect(text).toContain('ruleset unrecorded');
  });

  it('shows a model rationale when a model took part', async () => {
    await mount(ctx({ ai_involved: true, ai_rationale: 'picked the restart campaign' }));
    expect(chip('a model took part')!.getAttribute('title')).toBe('picked the restart campaign');
  });
});
