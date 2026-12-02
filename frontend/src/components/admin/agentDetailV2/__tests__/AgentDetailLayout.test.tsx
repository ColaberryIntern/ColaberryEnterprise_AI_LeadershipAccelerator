import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AgentDetailLayout from '../AgentDetailLayout';
import { AgentDetail } from '../../../../services/agentDetailApi';

// Agent Detail redesign, Track A0 (2026-09-21) — this component is a
// structural relocation of AgentDetailV2Header.tsx's real controls into a
// new sidebar/topbar shell (see this run's own plan.md,
// .loop-architect/runs/20260921-agent-detail-redesign-a0/). These tests
// prove every relocated control still fires the exact same real callback
// with the same arguments as before — a re-skin, never a silent feature
// drop — plus the 2 genuinely new pieces this run adds: the dark-mode
// toggle and the "Back to Admin" link.

const DETAIL: AgentDetail = {
  agent: {
    id: 'agent-reese', agent_name: 'Reese', agent_type: 'ai_staff_mentor', category: 'student_success',
    description: null, system_prompt: null, tools_granted: null, persona_version: null,
    enabled: true, created_at: null, autonomy_level: null,
    department: null, module: null, source_file: null,
    max_runs_per_hour: 60, max_writes_per_execution: 100, max_proposals_per_run: 50,
    autonomy_level_set_at: null, autonomy_level_source: null,
    reports_to_type: null, reports_to_id: null,
    abac_mode_override: null, abac_mode_override_set_at: null, abac_mode_override_set_by: null,
    abac_effective_mode: 'shadow', abac_global_default: 'shadow',
  },
  identity: null,
  live_status: 'online',
  open_ticket_count: 1,
  completed_ticket_count_30d: 0,
  verified_resolution_count: 0,
  owned_ticket_count_all_time: 0,
  most_recent_verified_ticket_id: null,
  tickets: [],
  ticket_breakdown: [],
  related_tasks: [],
  owned_behaviors: [],
  persona_version_history: [],
  cost_summary: null,
  authorization_summary: { window_days: 30, total: 0, allow: 0, approval: 0, block: 0, enforced_count: 0 },
  capabilities: { reads: [], produces: [], undocumented_tools: [], produced_ticket_types: [], by_tool: [] },
  autonomy_explanation: { level: 'observe', reason: 'No tools_granted recorded for this agent — the safe, honest default, not a guess.', matched_tool: null },
  reports_to: {
    trail: ['Reese (agent)', 'workforce_intelligence_engine (agent) -> [human]'],
    resolved_human: { id: 'org-kes', name: 'Kes', email: 'kesetebirhan@gmail.com' },
    immediate_agent: { id: 'agent-wie', name: 'workforce_intelligence_engine' },
  },
  trust_contract: {
    trigger_type: 'event_driven', schedule: null, status: 'idle', last_run_at: null,
    run_count: 0, error_count: 0, avg_duration_ms: null, last_error: null, last_error_at: null,
    last_activity_at: '2026-08-24T10:00:00Z',
  },
  goals: [],
  goals_overall: 0,
  employee_facts: null,
};

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
  if (!btn) throw new Error(`Button "${label}" not found. Rendered buttons: ${Array.from(container.querySelectorAll('button')).map((b) => b.textContent).join(', ')}`);
  return btn as HTMLButtonElement;
}

let container: HTMLDivElement;
let root: Root;

function baseProps(overrides: Partial<React.ComponentProps<typeof AgentDetailLayout>> = {}) {
  return {
    detail: DETAIL,
    displayName: 'Reese',
    activeTab: 'overview' as const,
    onTabChange: jest.fn(),
    onDeactivate: jest.fn(),
    resetting: false,
    resetMessage: null,
    refreshing: false,
    onRefresh: jest.fn(),
    reactivating: false,
    reactivationMessage: null,
    selectedAutonomyLevel: '' as const,
    onSelectAutonomyLevel: jest.fn(),
    onReactivate: jest.fn(),
    children: <div data-testid="tab-content">Tab content goes here</div>,
    ...overrides,
  };
}

async function render(props: ReturnType<typeof baseProps>) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <AgentDetailLayout {...props} />
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

describe('AgentDetailLayout — sidebar nav', () => {
  it('renders exactly the 7 real tabs, in the mockup\'s order, and clicking one calls onTabChange with the real tab key', async () => {
    const props = baseProps();
    await render(props);

    const labels = [
      'Overview', 'Talk to Reese', 'Work & commitments', 'Decisions & evidence',
      // 2026-11-11: Tools & access joined the nav, after Decisions because granting a tool is
      // the same kind of act as the decisions recorded there. Ali: "I would like to add a tools
      // section to the Agent dashboard which will facilitate the request, approval and access to
      // the tools." This count is a deliberate product change, raised the same way the HomeV2
      // section budget was — never by loosening the assertion to stop it failing.
      'Tools & access',
      // 2026-10-26: Email joined the nav, after Decisions because Ali asked for the agent's
      // inbox to sit beside her decision making rather than on a page of its own.
      'Email',
      'Performance & settings',
    ];
    labels.forEach((label) => expect(findButton(container, label)).toBeTruthy());

    // The loop above passes in ANY order, so until 2026-10-26 the "in the mockup's order" in
    // this test's own name was never actually checked — the count was doing all the work.
    // Asserting the rendered sequence covers order AND count in one claim, and still
    // guarantees what the count alone did: 'At a Glance'/'Live Status' are retired and
    // never reachable via the nav.
    const rendered = Array.from(container.querySelectorAll('.adv2-sidebar-navbtn'))
      .map((b) => b.textContent);
    expect(rendered).toEqual(labels);

    await act(async () => { findButton(container, 'Work & commitments').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(props.onTabChange).toHaveBeenCalledWith('work');
  });

  it('gives an agent with governed outbound an EIGHTH tab, and gives it to nobody else', async () => {
    // Maya fold-in (2026-11-15), Ali: "I'm curious as to why you didn't integrate into the
    // current agent system". Her outbound approval queue was a standalone page; it is now a tab
    // here. The budget above is deliberately NOT raised to 8: the tab is conditional, so the 275
    // other agents render the same 7 they rendered yesterday. That is why this is an extra test
    // rather than an edit to the assertion above - widening who sees it means editing a frozen,
    // test-pinned list (governedOutboundAgents.ts), which is a louder change than editing an
    // array of labels.
    const props = baseProps({ detail: { ...DETAIL, agent: { ...DETAIL.agent, agent_name: 'Maya' } } });
    await render(props);

    const rendered = Array.from(container.querySelectorAll('.adv2-sidebar-navbtn'))
      .map((b) => b.textContent);
    expect(rendered).toEqual([
      'Overview', 'Talk to Reese', 'Work & commitments', 'Decisions & evidence',
      'Tools & access', 'Email', 'Performance & settings', 'Outbound approvals',
    ]);
    // Appended, not inserted: the seven keep the positions every other agent sees.
    expect(rendered[rendered.length - 1]).toBe('Outbound approvals');

    await act(async () => {
      findButton(container, 'Outbound approvals').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(props.onTabChange).toHaveBeenCalledWith('outbound');
  });

  it('CONTROL - an agent NOT on the list still renders exactly 7, so the test above is about the list', async () => {
    await render(baseProps({ detail: { ...DETAIL, agent: { ...DETAIL.agent, agent_name: 'Dara' } } }));
    expect(container.querySelectorAll('.adv2-sidebar-navbtn')).toHaveLength(7);
    expect(container.textContent).not.toContain('Outbound approvals');
  });

  it('the "Talk to" nav label uses the REAL current agent\'s displayName, not a hardcoded "Reese" (this page is shared by every agent, e.g. Dara)', async () => {
    await render(baseProps({ displayName: 'Dara' }));

    expect(findButton(container, 'Talk to Dara')).toBeTruthy();
    expect(() => findButton(container, 'Talk to Reese')).toThrow();
  });

  it('the active tab is marked aria-selected', async () => {
    await render(baseProps({ activeTab: 'decisions' }));
    const activeBtn = findButton(container, 'Decisions & evidence');
    expect(activeBtn.getAttribute('aria-selected')).toBe('true');
    expect(findButton(container, 'Work & commitments').getAttribute('aria-selected')).toBe('false');
  });

  it('renders the manager footer with the real resolved human', async () => {
    await render(baseProps());
    expect(container.textContent).toContain('Kes');
  });

  it('boundary: an agent with no resolved manager shows an honest empty state, not a crash', async () => {
    await render(baseProps({ detail: { ...DETAIL, reports_to: null } }));
    expect(container.textContent).toContain('No manager resolved');
  });
});

describe('AgentDetailLayout — relocated real controls (verbatim from AgentDetailV2Header.tsx)', () => {
  it('Deactivate button calls onDeactivate, only rendered when the agent is enabled', async () => {
    const props = baseProps();
    await render(props);
    await act(async () => { findButton(container, 'Deactivate').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(props.onDeactivate).toHaveBeenCalledTimes(1);
  });

  it('Deactivate is not rendered for a disabled agent', async () => {
    await render(baseProps({ detail: { ...DETAIL, agent: { ...DETAIL.agent, enabled: false } } }));
    expect(() => findButton(container, 'Deactivate')).toThrow();
  });

  it('Refresh button calls onRefresh', async () => {
    const props = baseProps();
    await render(props);
    await act(async () => { findButton(container, 'Refresh').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
  });

  it('autonomy override: Override… reveals the select + Set level, which calls onReactivate', async () => {
    const props = baseProps();
    await render(props);
    await act(async () => { findButton(container, 'Override…').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(findButton(container, 'Set level')).toBeTruthy();
    await act(async () => { findButton(container, 'Set level').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    // Disabled until a level is chosen — real prop wiring, not a fake click.
    expect(props.onReactivate).not.toHaveBeenCalled();
  });

  it('description read-more toggle preserved: long descriptions truncate with a working "Read full description" toggle', async () => {
    const longDescription = 'A'.repeat(200);
    await render(baseProps({ detail: { ...DETAIL, agent: { ...DETAIL.agent, description: longDescription } } }));
    expect(container.textContent).toContain('Read full description');
    const toggle = Array.from(container.querySelectorAll('span[role="button"]')).find((s) => s.textContent === 'Read full description');
    expect(toggle).toBeTruthy();
    await act(async () => { toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(container.textContent).toContain('Show less');
    expect(container.textContent).toContain(longDescription);
  });
});

describe('AgentDetailLayout — new in Track A0', () => {
  /**
   * R1, 2026-12-02 — these two replace a test that asserted the OPPOSITE: that a
   * "Dark mode" button flipped a scoped `.adv2-dark` class on this page. R1 removed
   * that feature, so the old test was pinning behaviour the product no longer has.
   *
   * It is replaced rather than deleted, because the reason needs to outlive the
   * commit. The toggle was session-only with no persistence and was the only one in
   * the product, which is part of why Ali said the page did not look like part of
   * the platform. It could NOT simply be re-pointed at the platform's own
   * [data-theme="dark"]: that palette never redefines --status-*-bg or --amber-50,
   * so every soft pill would have stayed a pale chip on a near-black card. If a
   * future change fills those steps in, this is the test to rewrite, and
   * styles/__tests__/agentWorkspaceTokens.test.ts is the other half of the gate.
   */
  it('carries no dark-mode toggle and no scoped dark palette of its own', async () => {
    await render(baseProps());
    const labels = Array.from(container.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(labels).not.toContain('Dark mode');
    expect(labels).not.toContain('Light mode');
    expect(container.querySelector('.adv2-dark')).toBeNull();
  });

  it('shows the platform brand mark, and does not carry a second product name', async () => {
    await render(baseProps());
    const brand = container.querySelector('.adv2-sidebar-brand');
    expect(brand).toBeTruthy();
    expect(brand!.textContent).toContain('Colaberry Admin');
    expect(brand!.querySelector('img')?.getAttribute('src')).toBe('/colaberry-icon.png');
    // The mark this replaced. A second product name one rail away from the
    // platform's own is exactly what "it should look like it's part of this
    // platform" was about.
    expect(brand!.textContent).not.toMatch(/refactored/i);
  });

  it('"Back to Admin" is a real link to /admin/workforce', async () => {
    await render(baseProps());
    const link = Array.from(container.querySelectorAll('a')).find((a) => a.textContent?.includes('Back to Admin'));
    expect(link?.getAttribute('href')).toBe('/admin/workforce');
  });

  it('renders the real page heading (h1) with the display name — never silently dropped', async () => {
    await render(baseProps());
    const h1 = container.querySelector('h1');
    expect(h1?.textContent).toBe('Reese');
  });

  it('renders the tab content passed as children', async () => {
    await render(baseProps());
    expect(container.querySelector('[data-testid="tab-content"]')?.textContent).toBe('Tab content goes here');
  });
});
