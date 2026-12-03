import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AgentOverviewV2MainColumn from '../AgentOverviewV2MainColumn';
import { AgentDetail } from '../../../../services/agentDetailApi';

/**
 * The first tests this component has ever had.
 *
 * It shipped in 2026-09 with none, and that is not a trivia point: with its card
 * list unpinned, a stale header comment went on describing "11 real sections (6 in
 * MainColumn, 5 in Sidebar)" long after Capabilities was relocated to the Settings
 * tab, and an accepted plan was written from that number. These tests pin what the
 * column actually holds, so the next person counting can count from a test.
 *
 * Agent workspace R3, shape (2026-12-03) adds 2 group labels here. The assertions
 * below are deliberately about what grouping must NOT do: drop a card, or move one.
 */

// This repo sets the act() flag per test file; see AgentEmailTab.test.tsx.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE_AGENT: AgentDetail['agent'] = {
  id: 'agent-1', agent_name: 'Reese', agent_type: 'ai_staff_mentor', category: null,
  description: null, system_prompt: null, tools_granted: [], persona_version: null,
  enabled: true, created_at: null, autonomy_level: null,
  department: null, module: null, source_file: null,
  max_runs_per_hour: 60, max_writes_per_execution: 100, max_proposals_per_run: 50,
  autonomy_level_set_at: null, autonomy_level_source: null,
  reports_to_type: null, reports_to_id: null,
  abac_mode_override: null, abac_mode_override_set_at: null, abac_mode_override_set_by: null,
  abac_effective_mode: 'shadow', abac_global_default: 'shadow',
};

function buildDetail(overrides: Partial<AgentDetail> = {}): AgentDetail {
  return {
    agent: BASE_AGENT,
    identity: null,
    live_status: 'unknown',
    open_ticket_count: 0,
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
    autonomy_explanation: { level: 'observe', reason: 'No tools_granted recorded for this agent.', matched_tool: null },
    reports_to: null,
    trust_contract: {
      trigger_type: 'on_demand', schedule: null, status: 'idle', last_run_at: null, run_count: 0,
      error_count: 0, avg_duration_ms: null, last_error: null, last_error_at: null, last_activity_at: null,
    },
    goals: [],
    goals_overall: 0,
    employee_facts: null,
    ...overrides,
  } as AgentDetail;
}

let container: HTMLDivElement;
let root: Root;

async function render(detail: AgentDetail = buildDetail()) {
  await act(async () => {
    root.render(<AgentOverviewV2MainColumn detail={detail} onNavigate={jest.fn()} />);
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

describe('AgentOverviewV2MainColumn: what this column actually holds', () => {
  it('holds 4 cards, which is the number a plan should be written from', async () => {
    await render();
    const headings = Array.from(container.querySelectorAll('.adv2-card > h2'))
      .map((el) => (el.textContent ?? '').trim());
    expect(headings).toHaveLength(4);
  });
});

describe('AgentOverviewV2MainColumn: R3 group labels', () => {
  it('renders exactly the 2 group labels, in order', async () => {
    await render();
    const labels = Array.from(container.querySelectorAll('.adv2-group-label'))
      .map((el) => el.textContent);
    expect(labels).toEqual(['Trust and evidence', 'Work this agent owns']);
  });

  it('drops no card: every original section is still on the page', async () => {
    await render();
    const text = container.textContent ?? '';
    for (const heading of ['Trust Contract', 'Trust evidence', 'Scheduled work', 'Capabilities']) {
      expect(text).toContain(heading);
    }
  });

  it('moves no card: the section order is the order it has always been', async () => {
    await render();
    const headings = Array.from(container.querySelectorAll('.adv2-card > h2'))
      .map((el) => (el.textContent ?? '').trim());
    const trust = headings.findIndex((t) => t.startsWith('Trust Contract'));
    const evidence = headings.findIndex((t) => t.startsWith('Trust evidence'));
    const scheduled = headings.findIndex((t) => t.startsWith('Scheduled work'));
    const caps = headings.findIndex((t) => t.startsWith('Capabilities'));
    expect(trust).toBeLessThan(evidence);
    expect(evidence).toBeLessThan(scheduled);
    expect(scheduled).toBeLessThan(caps);
  });

  it('each label is an h3, so grouping is structural and not colour alone', async () => {
    await render();
    const labels = Array.from(container.querySelectorAll('.adv2-group-label'));
    expect(labels).toHaveLength(2);
    for (const el of labels) {
      expect(el.tagName).toBe('H3');
    }
  });
});
