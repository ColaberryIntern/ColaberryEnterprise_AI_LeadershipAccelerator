import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AgentOverviewV2WorkExplained from '../AgentOverviewV2WorkExplained';
import { AgentExplainability } from '../../../../services/agentExplainabilityApi';

// "Work, explained" — the Overview tab's narrative preview of the same real
// Decision Journal data AgentWorkDecisionsTab.tsx already fetches. No new
// backend data: this component reuses getAgentExplainability() verbatim.

jest.mock('../../../../services/agentExplainabilityApi', () => ({ getAgentExplainability: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getAgentExplainability } = require('../../../../services/agentExplainabilityApi') as { getAgentExplainability: jest.Mock };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

async function renderCard(onNavigate = jest.fn()) {
  await act(async () => {
    root.render(<AgentOverviewV2WorkExplained agentId="agent-1" onNavigate={onNavigate} />);
    await new Promise((r) => setTimeout(r, 0));
  });
  return onNavigate;
}

const EMPTY: AgentExplainability = { agentId: 'agent-1', agentName: 'Reese', events: [], proposedActions: [] };

describe('AgentOverviewV2WorkExplained', () => {
  it('shows the honest empty state when nothing has been recorded', async () => {
    getAgentExplainability.mockResolvedValue(EMPTY);
    await renderCard();
    expect(container.textContent).toContain('No decisions or events recorded for this agent yet.');
  });

  it('shows an error state on failure, not a silent blank card', async () => {
    getAgentExplainability.mockRejectedValue({ response: { data: { error: 'DB unavailable' } } });
    await renderCard();
    expect(container.textContent).toContain('DB unavailable');
  });

  it('merges real events and proposed actions into one timeline, most recent first', async () => {
    getAgentExplainability.mockResolvedValue({
      agentId: 'agent-1',
      agentName: 'Reese',
      events: [
        { eventType: 'llm.call', outcome: 'success', model: 'gpt-4o', costUsd: 0.02, durationMs: 400, createdAt: '2026-09-20T10:00:00Z', authorization: null },
      ],
      proposedActions: [
        { actionType: 'send_followup', reason: 'Student inactive 9 days', status: 'approved', confidence: 0.8, createdAt: '2026-09-20T12:00:00Z', reviewedAt: null },
      ],
    } as AgentExplainability);

    await renderCard();

    const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent || '');
    expect(items.length).toBe(2);
    // The later proposedAction (12:00) renders before the earlier event (10:00).
    expect(items[0]).toContain('send_followup');
    expect(items[1]).toContain('llm.call');
  });

  it('shows a real authorization verdict line for an authorization-shaped event, exactly as the Decision Journal does', async () => {
    getAgentExplainability.mockResolvedValue({
      agentId: 'agent-1',
      agentName: 'Reese',
      events: [
        { eventType: 'agent.authorization', outcome: 'success', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T10:00:00Z', authorization: { verdict: 'block', reason: 'kill_switch_active', mode: 'shadow', enforced: false } },
      ],
      proposedActions: [],
    } as AgentExplainability);

    await renderCard();

    // Agent Detail polish round 5 (2026-09-30) — the raw 'block' verdict now
    // renders as the relabeled real header "BLOCKED" (see
    // AgentOverviewV2WorkExplained.tsx's VERDICT_LABEL), never the bare enum.
    expect(container.textContent).toContain('BLOCKED');
    expect(container.textContent).toContain('kill_switch_active');
  });

  it('relabels every real verdict/outcome/status value into a clearer header, and falls back to the raw value for anything unmapped', async () => {
    getAgentExplainability.mockResolvedValue({
      agentId: 'agent-1',
      agentName: 'Reese',
      events: [
        { eventType: 'agent.authorization', outcome: 'success', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T09:00:00Z', authorization: { verdict: 'allow', reason: 'ok', mode: 'enforce', enforced: true } },
        { eventType: 'llm.call', outcome: 'failure', model: 'gpt-4o', costUsd: 0.01, durationMs: 200, createdAt: '2026-09-20T08:00:00Z', authorization: null },
        { eventType: 'weird.event', outcome: 'partial_unmapped', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T07:00:00Z', authorization: null },
      ],
      proposedActions: [
        { actionType: 'send_followup', reason: 'x', status: 'expired', confidence: 0.5, createdAt: '2026-09-20T11:00:00Z', reviewedAt: null },
      ],
    } as AgentExplainability);

    await renderCard();

    expect(container.textContent).toContain('EXPIRED');
    expect(container.textContent).toContain('ALLOWED');
    expect(container.textContent).toContain('FAILED');
    // An unmapped real value falls back to its own raw string, never blank.
    expect(container.textContent).toContain('partial_unmapped');
  });

  // Agent workspace R2 (2026-12-02) — this fixture used to be 10 BYTE-IDENTICAL
  // llm.call events, which now collapse into a single grouped row, so it would
  // have measured grouping rather than the cap it is named for. The events are
  // distinguishable now; the cap is still what is under test. Grouping gets its
  // own tests below.
  it('caps the preview at 6 entries even when more are real', async () => {
    const events = Array.from({ length: 10 }, (_, i) => ({
      eventType: `llm.call.step${i}`, outcome: 'success', model: null, costUsd: null, durationMs: null,
      createdAt: `2026-09-2${i}T00:00:00Z`, authorization: null,
    }));
    getAgentExplainability.mockResolvedValue({ agentId: 'agent-1', agentName: 'Reese', events, proposedActions: [] } as AgentExplainability);

    await renderCard();

    expect(container.querySelectorAll('li').length).toBe(6);
  });

  // Agent workspace R2 (2026-12-02) — the three contradictions release. An
  // agent running the same authorization check repeatedly filled this six-row
  // preview with identical "ALLOWED — Authorization check — ok" lines, so the
  // card showed almost nothing about what the agent did.
  describe('repeated identical entries are grouped', () => {
    const authEvent = (createdAt: string, reason = 'ok') => ({
      eventType: 'agent.authorization', outcome: 'success', model: null, costUsd: null, durationMs: null,
      createdAt, authorization: { verdict: 'allow', reason, mode: 'enforce', enforced: true },
    });

    it('collapses a run of identical checks into ONE row carrying the real count', async () => {
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1',
        agentName: 'Reese',
        events: [authEvent('2026-09-20T10:00:00Z'), authEvent('2026-09-20T09:00:00Z'), authEvent('2026-09-20T08:00:00Z')],
        proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      expect(container.querySelectorAll('li').length).toBe(1);
      expect(container.textContent).toContain('ALLOWED');
      expect(container.textContent).toContain('\u00d73');
    });

    it('frees the preview for real work instead of spending it on repeats', async () => {
      // 5 identical checks then 3 genuinely different events. Ungrouped, the
      // repeats would occupy 5 of the 6 slots and the older events would never
      // be seen at all.
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1',
        agentName: 'Reese',
        events: [
          authEvent('2026-09-20T20:00:00Z'), authEvent('2026-09-20T19:00:00Z'), authEvent('2026-09-20T18:00:00Z'),
          authEvent('2026-09-20T17:00:00Z'), authEvent('2026-09-20T16:00:00Z'),
          { eventType: 'send.email', outcome: 'success', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T15:00:00Z', authorization: null },
          { eventType: 'db.write', outcome: 'failure', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T14:00:00Z', authorization: null },
          { eventType: 'llm.call', outcome: 'success', model: null, costUsd: null, durationMs: null, createdAt: '2026-09-20T13:00:00Z', authorization: null },
        ],
        proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      expect(container.querySelectorAll('li').length).toBe(4);
      expect(container.textContent).toContain('send.email');
      expect(container.textContent).toContain('db.write');
      expect(container.textContent).toContain('llm.call');
    });

    it('groups only CONSECUTIVE runs, so a real alternation still reads as separate rows in order', async () => {
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1',
        agentName: 'Reese',
        events: [
          authEvent('2026-09-20T12:00:00Z'),
          {
            eventType: 'agent.authorization', outcome: 'success', model: null, costUsd: null, durationMs: null,
            createdAt: '2026-09-20T11:00:00Z',
            authorization: { verdict: 'block', reason: 'kill_switch_active', mode: 'enforce', enforced: true },
          },
          authEvent('2026-09-20T10:00:00Z'),
        ],
        proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent || '');
      expect(items.length).toBe(3);
      expect(items[0]).toContain('ALLOWED');
      expect(items[1]).toContain('BLOCKED');
      expect(items[2]).toContain('ALLOWED');
      // Nothing was merged, so nothing carries a count.
      expect(container.textContent).not.toContain('\u00d72');
    });

    it('a run of two different reasons is NOT merged — the detail text is part of what makes a row identical', async () => {
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1',
        agentName: 'Reese',
        events: [authEvent('2026-09-20T10:00:00Z', 'within_rate_limit'), authEvent('2026-09-20T09:00:00Z', 'owner_is_admin')],
        proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      expect(container.querySelectorAll('li').length).toBe(2);
      expect(container.textContent).toContain('within_rate_limit');
      expect(container.textContent).toContain('owner_is_admin');
    });

    it('a single entry renders with no count badge at all', async () => {
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1', agentName: 'Reese', events: [authEvent('2026-09-20T10:00:00Z')], proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      expect(container.querySelectorAll('li').length).toBe(1);
      // No "x1" badge on an ungrouped row, and nothing claiming identical entries.
      expect(container.textContent).not.toContain('\u00d71');
      expect(container.querySelector('[title*="identical entries"]')).toBeNull();
    });

    it('a grouped row exposes the run span in its title, so the count is inspectable', async () => {
      getAgentExplainability.mockResolvedValue({
        agentId: 'agent-1',
        agentName: 'Reese',
        events: [authEvent('2026-09-20T10:00:00Z'), authEvent('2026-09-20T09:00:00Z')],
        proposedActions: [],
      } as AgentExplainability);

      await renderCard();

      const badge = container.querySelector('[title*="identical entries"]');
      expect(badge).toBeTruthy();
      expect(badge!.getAttribute('title')).toContain('2 identical entries');
    });
  });

  it('"View full decision journal" calls onNavigate with the real decisions tab key', async () => {
    getAgentExplainability.mockResolvedValue(EMPTY);
    const onNavigate = await renderCard();

    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'View full decision journal')!;
    await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

    expect(onNavigate).toHaveBeenCalledWith('decisions');
  });
});
